/** The workflow store on an `@okikio/sql` database instead of a Postgres.js pool: here, node-postgres. @module */
import { databaseUrl } from './fixtures/database.ts';
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { after, before, describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { expect } from '@std/expect';
import pg from 'pg';
import { Observable } from '@okikio/observables';
import { proxy } from './fixtures/commit.ts';
import * as sql from '@okikio/sql/postgres';
import { fn, types } from '@okikio/sql/postgres';
import { database } from '@okikio/sql/postgres/pg';
import * as schema from '@okikio/schema';
import * as storage from '@okikio/storage/workflow/postgres';
import * as admin from '@okikio/storage/workflow/postgres/admin';
import * as workflow from '@okikio/workflow';
import { identity } from '@okikio/workflow/execution';
import { Engine } from './scenarios/events.ts';
import { Policy, Work } from './scenarios/execution.ts';

const url = databaseUrl();
const pool = new pg.Pool({ connectionString: url, max: 6 });
const db = database(pool);
const space = sql.schema('utils_workflow_database_test');
const notes = space.table('notes', { id: sql.column(types.text()), value: sql.column(types.text()) });
const policy = workflow.PolicySchema.parse({ ...Policy, claims: { ...Policy.claims, leaseMs: 60_000 } });

before(async () => {
	await pool.query('drop schema if exists utils_workflow_database_test cascade');
	await sql.execute(db, sql.createSchema('utils_workflow_database_test'));
	for (const statement of sql.tableStatements(notes)) await sql.execute(db, statement);
	await storage.migrate({ database: db });
});
after(async () => {
	await pool.query('drop schema if exists utils_workflow_database_test cascade');
	await pool.end();
});

/** Admit and claim one job on a store over the node-postgres database. */
async function fixture(test: TestContext) {
	const namespace = crypto.randomUUID();
	const store = storage.open({ database: db, namespace });
	const client = workflow.client({ store, policy });
	const ref = await client.trigger(Work, { value: 7 }, { scope: 'database', key: namespace });
	const host = await store.register('database-test', [identity(Work)], Engine.id, {
		activations: 1,
		activities: 1,
	}, 60_000);
	test.after(async () => {
		await store.leave(host);
		await store[Symbol.asyncDispose]();
	});
	const job = (await store.take(host, [identity(Work)]))!;
	expect(job).toBeDefined();
	return { namespace, store, client, ref, job, options: { key: 'note', input: 7, result: schema.string() } };
}

describe('workflow store on an @okikio/sql database', { concurrency: false, timeout: 30_000 }, () => {
	it('reads the migration state and checks the schema', async () => {
		expect(await storage.migrationStatus({ database: db })).toMatchObject({ state: 'current' });
		const store = storage.open({ database: db, namespace: crypto.randomUUID() });
		await store.check();
		await store[Symbol.asyncDispose]();
	});

	it('refuses notifications, which need LISTEN', () => {
		expect(() => storage.open({ database: db, namespace: 'n', notifications: true })).toThrow('Postgres.js');
	});

	it('commits domain SQL and its receipt together, and rolls both back', async (test) => {
		const { namespace, store, job, options } = await fixture(test);
		await expect(store.transaction(job.claim, options, async (transaction, receipt) => {
			await sql.execute(transaction, sql.insert(notes, { id: `${namespace}:gone`, value: 'provisional' }));
			await receipt.save('first');
			throw new Error('undo');
		})).rejects.toThrow('undo');
		const saved = await store.transaction(job.claim, options, async (transaction, receipt) => {
			await sql.execute(transaction, sql.insert(notes, { id: `${namespace}:kept`, value: 'kept' }));
			return await receipt.save('second');
		});
		expect(saved.value).toBe('second');
		const ids = await sql.rows(
			db,
			sql.select({ id: notes.c.id }).from(notes).where(fn.startsWith(notes.c.id, `${namespace}:`)),
		);
		expect(ids).toEqual([{ id: `${namespace}:kept` }]);
		expect(await store.getReceipt(job.claim, options)).toEqual({ value: 'second' });
	});

	it('replays one committed answer across concurrent calls, retries and reopened clients', async () => {
		const namespace = crypto.randomUUID();
		await using store = storage.open({ database: db, namespace });
		const jobs = store.jobs(policy);
		const key = crypto.randomUUID();
		const request = { scope: 'database', key, input: { value: 2 } };
		let writes = 0;
		const save = ({ transaction }: typeof jobs) =>
			transaction(request, async ({ tx, input, submit }) => {
				const id = crypto.randomUUID();
				writes++;
				await sql.execute(tx, sql.insert(notes, { id, value: key }));
				const job = await submit(Work, input);
				return { id, job };
			});
		const pending = save(jobs);
		const answers = Observable.from(pending);
		const [first, second] = await Promise.all([pending, save(jobs)]);
		const observed = [];
		for await (const answer of answers) observed.push(answer);
		expect(observed).toEqual([first]);
		expect(second).toEqual(first);
		await using reopened = storage.open({ database: db, namespace });
		expect(await save(reopened.jobs(policy))).toEqual(first);
		expect((await jobs.get(Work, first.job)).ref.id).toBe(first.job.id);
		await expect(jobs.transaction({ ...request, input: { value: 3 } }, async () => {
			throw new Error('conflicting input must never enter the callback');
		})).rejects.toMatchObject({ code: 'admission_conflict' });
		expect(writes).toBe(1);
		expect(await sql.rows(db, sql.select({ id: notes.c.id }).from(notes).where(notes.c.value.eq(key))))
			.toEqual([{ id: first.id }]);
	});

	it('does not attach a new record to a job that was submitted without a transaction result', async () => {
		await using store = storage.open({ database: db, namespace: crypto.randomUUID() });
		const jobs = store.jobs(policy);
		const request = { scope: 'database', key: crypto.randomUUID(), input: { value: 3 } };
		const original = await jobs.submit(Work, request.input, request);
		await expect(jobs.transaction(request, async ({ tx, input, submit }) => {
			await sql.execute(tx, sql.insert(notes, { id: request.key, value: request.key }));
			return await submit(Work, input);
		})).rejects.toMatchObject({ code: 'admission_conflict' });
		expect(await sql.rows(db, sql.select({ id: notes.c.id }).from(notes).where(notes.c.id.eq(request.key))))
			.toEqual([]);
		expect(await jobs.submit(Work, request.input, request)).toEqual(original);
	});

	it('rolls back a failed await and a caught submission failure, then permits a new attempt', async () => {
		await using store = storage.open({ database: db, namespace: crypto.randomUUID() });
		const jobs = store.jobs(policy);
		const key = crypto.randomUUID();
		const request = { scope: 'database', key, input: { value: 1 } };
		const row = sql.insert(notes, { id: key, value: key });
		const failed = jobs.transaction(request, async ({ tx, submit, input }) => {
			await sql.execute(tx, row);
			await submit(Work, input);
			throw new Error('cannot save');
		});
		await expect(Observable.from(failed).forEach(() => {})).rejects.toThrow('cannot save');
		await expect(jobs.transaction(request, async ({ tx, submit }) => {
			await sql.execute(tx, row);
			await submit(Work, { value: Number.NaN }).catch(() => undefined);
		})).rejects.toThrow();
		await expect(jobs.transaction(request, async ({ tx }) => {
			await sql.execute(tx, row);
		})).rejects.toMatchObject({ code: 'submission_required' });
		await expect(jobs.transaction(request, async ({ tx, submit, input }) => {
			await sql.execute(tx, row);
			await submit(Work, input);
			await submit(Work, input).catch(() => undefined);
		})).rejects.toMatchObject({ code: 'duplicate_submission' });
		await expect(jobs.transaction(request, async ({ tx, input, submit }) => {
			await sql.execute(tx, row);
			await submit(Work, input);
			return () => input;
		})).rejects.toThrow();
		const ref = await jobs.transaction(request, async ({ tx, submit }) => {
			await sql.execute(tx, row);
			return await submit(Work, { value: 2 });
		});
		expect((await jobs.get(Work, ref)).ref.id).toBe(ref.id);
	});
	it('recovers the saved business row after PostgreSQL commits but the reply is lost', async (test) => {
		const upstream = new URL(url);
		if (!['127.0.0.1', 'localhost'].includes(upstream.hostname) || upstream.searchParams.has('sslmode')) {
			return test.skip('The COMMIT fixture only forwards a local plaintext test connection.');
		}
		await using fault = await proxy(upstream.hostname, Number(upstream.port || 5432));
		upstream.hostname = '127.0.0.1';
		upstream.port = new URL(fault.url).port;
		const client = new pg.Pool({ connectionString: upstream.href, max: 1, ssl: false });
		test.after(() => client.end());
		const namespace = crypto.randomUUID();
		await using first = storage.open({ database: database(client), namespace });
		await using retry = storage.open({ database: db, namespace });
		const key = crypto.randomUUID();
		const request = { scope: 'database', key, input: { value: 7 } };
		const save = (jobs: ReturnType<typeof first.jobs>) =>
			jobs.transaction(request, async ({ tx, input, submit }) => {
				const id = crypto.randomUUID();
				await sql.execute(tx, sql.insert(notes, { id, value: key }));
				return { id, job: await submit(Work, input) };
			});
		fault.arm('after');
		await expect(save(first.jobs(policy))).rejects.toThrow();
		expect(fault.events.at(-1)?.mode).toBe('after');
		const recovered = await save(retry.jobs(policy));
		expect(await sql.rows(db, sql.select({ id: notes.c.id }).from(notes).where(notes.c.value.eq(key))))
			.toEqual([{ id: recovered.id }]);
	});

	it('rejects late submissions and the removed callback form before it can drop a write', async () => {
		await using store = storage.open({ database: db, namespace: crypto.randomUUID() });
		const jobs = store.jobs(policy);
		const request = { scope: 'database', key: crypto.randomUUID(), input: { value: 1 } };
		let later: (() => Promise<unknown>) | undefined;
		await jobs.transaction(request, async ({ input, submit }) => {
			later = () => submit(Work, input);
			return await submit(Work, input);
		});
		await expect(later!()).rejects.toMatchObject({ code: 'transaction_closed' });
		// @ts-expect-error JavaScript callers must migrate their fourth argument too.
		await expect(jobs.submit(Work, request.input, request, async () => {})).rejects.toThrow('jobs.transaction');
	});

	it('rolls back the record and releases the job key when the caller fails after submission', async (test) => {
		const { client } = await fixture(test);
		const key = crypto.randomUUID();
		const options = { scope: 'database', key };
		await expect(storage.begin(db, async (transaction) => {
			await sql.execute(transaction, sql.insert(notes, { id: key, value: 'provisional' }));
			await client.in(transaction).submit(Work, { value: 1 }, options);
			throw new Error('cancel save');
		})).rejects.toThrow('cancel save');

		// A surviving job would reject the changed input. A surviving record would appear in the final query.
		const ref = await storage.begin(db, async (transaction) => {
			await sql.execute(transaction, sql.insert(notes, { id: key, value: 'saved' }));
			return await client.in(transaction).submit(Work, { value: 2 }, options);
		});
		expect((await client.get(Work, ref)).ref.id).toBe(ref.id);
		const rows = await sql.rows(
			db,
			sql.select({ value: notes.c.value }).from(notes).where(fn.startsWith(notes.c.id, key)),
		);
		expect(rows).toEqual([{ value: 'saved' }]);
	});

	it('admits work in the caller transaction opened with begin', async (test) => {
		const { store, client } = await fixture(test);
		const key = crypto.randomUUID();
		const ref = await storage.begin(db, async (transaction) => {
			await sql.execute(transaction, sql.insert(notes, { id: key, value: 'with job' }));
			return await client.in(transaction).submit(Work, { value: 1 }, { scope: 'database', key });
		});
		expect((await client.get(Work, ref)).ref.id).toBe(ref.id);
		await expect(
			db.begin((transaction) => client.in(transaction).submit(Work, { value: 2 }, { scope: 'database', key: 'x' })),
		)
			.rejects.toMatchObject({ code: 'transaction_binding' });
		const inspected = await storage.inspector({ database: db, namespace: store.namespace }).inspect(ref);
		expect(inspected.run.ref.id).toBe(ref.id);
	});
	it('serves the declared operator views and persists a change under the authenticated actor', async (test) => {
		const { namespace, store, ref, job } = await fixture(test);
		const inspector = storage.inspector({ database: db, namespace });
		const fetch = admin.handler(admin.routes({ inspector, store }), {
			authorize: () => true,
			actor: () => 'duty-operator',
		});
		const url = 'https://operator.invalid';
		const target = {
			id: ref.id,
			scope: ref.scope,
			kind: ref.definition.kind,
			definition: ref.definition.id,
			version: ref.definition.version,
		};
		const query = new URLSearchParams(target);
		const dispatches = new URLSearchParams({
			scope: ref.scope,
			from: new Date(Date.now() - 60_000).toISOString(),
			to: new Date().toISOString(),
		});
		for (
			const path of [
				'/scopes',
				'/constraints',
				'/capacity',
				'/hosts',
				'/queue?scope=database',
				'/dispatches?' + dispatches,
				'/runs/inspect?' + query,
				'/runs/explain?' + query + '&job=' + job.claim.jobId,
			]
		) {
			const reply = await fetch(new Request(url + path));
			const value = await reply.json();
			if (reply.status !== 200) throw new Error(path + ' returned ' + reply.status + ': ' + JSON.stringify(value));
			expect(value.observedAt).toEqual(expect.any(String));
		}
		const reason = 'Investigate admission.';
		const pause = () =>
			fetch(
				new Request(url + '/runs/pause', {
					method: 'POST',
					body: JSON.stringify({ ref: target, revision: 0, reason }),
				}),
			);
		expect(await (await pause()).json()).toEqual({ paused: true, revision: 1 });
		expect((await pause()).status).toBe(409);
		const audit = await pool.query(
			'select actor, reason, action from utils_workflow.audit where namespace = $1 and run = $2',
			[namespace, ref.id],
		);
		expect(audit.rows).toEqual([{ actor: 'duty-operator', reason, action: 'pause' }]);
	});
});
