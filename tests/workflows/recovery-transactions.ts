import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { expect } from '@std/expect';
import postgresjs from 'postgres';
import * as workflow from '@okikio/workflow';
import * as postgres from '@okikio/storage/workflow/postgres';
import { identity } from '@okikio/workflow/execution';
import { ImportEngine, ImportPolicy, Parse, Resolution, Verify } from './scenarios/import.ts';
import { Acquire, Expire, ResearchPolicy } from './scenarios/research.ts';
import { BatchResultSchema, digest, IdentitySchema } from './scenarios/contracts.ts';
import { Child, host, provider, research, source, sql, until, url } from './recovery-fixture.ts';

/** Register the recovery transactions cases in the parent suite. */
export function registerCases() {
	it('repeats schema setup safely and accepts work with no worker', async () => {
		await postgres.migrate({ database: sql });
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		await store.check();
		const client = workflow.client({ store, policy: ImportPolicy });
		const { ref } = await source(client);
		expect((await client.get(Parse, ref)).state).toBe('waiting');
		expect(await sql`select id from utils_workflow.hosts where namespace=${store.namespace}`).toHaveLength(0);
	});

	it('rolls back source and job together and rejects foreign or finished transactions', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const client = workflow.client({ store, policy: ImportPolicy });
		const input = {
			scope: crypto.randomUUID(),
			source: crypto.randomUUID(),
			revision: 1,
			digest: await digest('name\nAda'),
		};
		await expect(postgres.begin(sql, async (transaction) => {
			await transaction`insert into sources(scope,id,revision,digest,body) values (${input.scope},${input.source},1,${input.digest},'name\nAda')`;
			await client.in(transaction).submit(Parse, input, { scope: input.scope, key: 'rollback' });
			throw new Error('rollback');
		})).rejects.toThrow('rollback');
		expect(await sql`select id from sources where scope=${input.scope}`).toHaveLength(0);
		expect(await sql`select id from utils_workflow.runs where namespace=${store.namespace}`).toHaveLength(0);
		let ended: unknown;
		await postgres.begin(sql, async (transaction) => {
			ended = transaction;
		});
		await expect(client.in(ended).submit(Parse, input, { scope: input.scope, key: 'ended' })).rejects.toMatchObject({
			code: 'transaction_binding',
		});
		await expect(client.in(sql).submit(Parse, input, { scope: input.scope, key: 'pool' })).rejects.toMatchObject({
			code: 'transaction_binding',
		});
		const other = postgresjs(url);
		try {
			await expect(
				postgres.begin(
					other,
					async (transaction) =>
						await client.in(transaction).submit(Parse, input, { scope: input.scope, key: 'foreign' }),
				),
			).rejects.toMatchObject({ code: 'transaction_binding' });
		} finally {
			await other.end();
		}
	});

	it('accepts one matching command and rejects changed input, policy, scope, or definition', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const client = workflow.client({ store, policy: ImportPolicy });
		const { input, ref } = await source(client);
		const refs = await Promise.all(
			Array.from(
				{ length: 8 },
				() => client.submit(Parse, input, { scope: input.scope, key: `source:${input.source}` }),
			),
		);
		expect(refs.every((value) => value.id === ref.id)).toBe(true);
		await expect(client.submit(Parse, { ...input, revision: 2 }, { scope: input.scope, key: `source:${input.source}` }))
			.rejects.toMatchObject({ code: 'admission_conflict' });
		const changed = workflow.client({ store, policy: { ...ImportPolicy, version: '2' } });
		await expect(changed.submit(Parse, input, { scope: input.scope, key: `source:${input.source}` })).rejects
			.toMatchObject({ code: 'admission_conflict' });
		await expect(client.get(Resolution, ref)).rejects.toMatchObject({ code: 'reference_conflict' });
		await expect(client.get(Parse, { ...ref, scope: crypto.randomUUID() })).rejects.toMatchObject({
			code: 'reference_conflict',
		});
	});

	for (const boundary of ['import.rows.committed', 'import.source.committed', 'import.batch.committed']) {
		it(`the import application resumes after SIGKILL at ${boundary}, preserving rows, corrections, and batch receipts`, async (test) => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({ database: sql, namespace });
			const client = workflow.client({ store, policy: ImportPolicy });
			const first = host(namespace, boundary);
			let replacement: Child | undefined;
			try {
				await first.ready();
				const { input, ref } = await source(
					client,
					'name\n' + Array.from({ length: 1005 }, (_, index) => `name-${index}`).join('\n'),
				);
				await first.event(boundary);
				await first.kill();
				await sql`update source_rows set correction='customer correction' where scope=${input.scope} and source=${input.source} and position=1`;
				// A lost response can send the original request back after its worker has already died.
				const retry = await client.submit(Parse, input, { scope: input.scope, key: `source:${input.source}` });
				expect(retry.id).toBe(ref.id);
				replacement = host(namespace, '', 'node', { POLL_ONLY: '1' });
				await replacement.ready();
				const imported = await client.wait(Parse, ref, { signal: AbortSignal.timeout(20_000), intervalMs: 25 });
				expect(imported.status).toBe('verified');
				expect(imported.rows).toBe(1005);
				await client.wait(Resolution, imported.next!, { signal: AbortSignal.timeout(20_000), intervalMs: 25 });
				const rows = await sql`select * from source_rows where scope=${input.scope} order by position`;
				const accounts = await sql`select * from accounts where scope=${input.scope} order by position`;
				expect(rows).toHaveLength(1005);
				expect(accounts).toHaveLength(1005);
				expect(rows[0]!.original).toEqual(['name-0']);
				expect(rows[0]!.correction).toBe('customer correction');
				// The SQL upsert could repeat and still leave exactly 1,005 rows. The correction distinguishes
				// a replayed write from a saved receipt when the first batch committed before the crash.
				const expected = boundary === 'import.batch.committed' ? 'name-0' : 'customer correction';
				expect(accounts[0]!.value).toBe(expected);
				const runs = await sql`select * from utils_workflow.runs where namespace=${namespace}`;
				expect(runs).toHaveLength(2);
				expect(runs.every((run) => run.state === 'completed')).toBe(true);
				const abandoned =
					await sql`select * from utils_workflow.attempts where namespace=${namespace} and state='abandoned'`;
				expect(abandoned.length).toBeGreaterThan(0);
				const receipts =
					await sql`select r.value from utils_workflow.receipts r join utils_workflow.jobs j on j.namespace=r.namespace and j.id=r.job where r.namespace=${namespace} and r.key='batch-v1' order by j.path`;
				expect(receipts).toHaveLength(2);
				expect(BatchResultSchema.parse((receipts[0]!.value as { value: unknown }).value).count).toBe(1000);
				expect(BatchResultSchema.parse((receipts[1]!.value as { value: unknown }).value).count).toBe(5);
				test.diagnostic(
					`Import ${ref.id} resumed by polling with ${accounts.length} accounts and ${receipts.length} batch receipts.`,
				);
			} finally {
				await first.close();
				await replacement?.close();
			}
		});
	}

	it('malformed CSV retains rejection and independently verifies original bytes', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const execution = host(namespace, 'import.source.committed');
		let replacement: Child | undefined;
		try {
			await execution.ready();
			const { input, ref } = await source(client, 'name\n"unterminated');
			await execution.event('import.source.committed');
			await execution.kill();
			replacement = host(namespace);
			await replacement.ready();
			const result = await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
			expect(result.status).toBe('rejected');
			await client.wait(Verify, result.next!, { signal: AbortSignal.timeout(15_000) });
			expect(await sql`select * from accounts where scope=${input.scope}`).toHaveLength(0);
			expect((await sql`select * from sources where scope=${input.scope}`)[0]!.verified).toBe(true);
		} finally {
			await execution.close();
			await replacement?.close();
		}
	});

	it('the import application rejects late writes from the old worker after its replacement finishes', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const old = host(namespace, 'import.batch.before-write');
		let replacement: Child | undefined;
		try {
			await old.ready();
			const { input, ref } = await source(client);
			await old.event('import.batch.before-write');
			old.child.kill('SIGSTOP');
			// SIGSTOP can freeze a background admission transaction with the namespace lock.
			// Observe its database-side release before registration's shorter lock timeout;
			// each nonblocking probe commits, so it cannot retain the lock itself. This
			// does not claim that every old connection closed or that process cleanup ran.
			await until(() =>
				sql.begin(async (transaction) => {
					// Match the placement admission key used by the PostgreSQL adapter.
					const rows = await transaction`select pg_try_advisory_xact_lock(
					hashtextextended(${namespace}, 776161009)
				) as available`;
					return rows[0]!.available === true;
				})
			);
			expect(old.child.exitCode).toBeNull();
			expect(old.child.signalCode).toBeNull();
			replacement = host(namespace);
			await replacement.ready();
			const imported = await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
			await client.wait(Resolution, imported.next!, { signal: AbortSignal.timeout(15_000) });
			old.child.kill('SIGCONT');
			old.child.kill('SIGUSR1');
			await until(async () => {
				const rows =
					await sql`select * from utils_workflow.attempts where namespace=${namespace} and state='abandoned'`;
				return rows.length > 0;
			});
			expect(await sql`select * from accounts where scope=${input.scope}`).toHaveLength(2);
		} finally {
			await old.close();
			await replacement?.close();
		}
	});

	for (
		const boundary of [
			'research.remote.committed',
			'research.stage.before-write',
			'research.publication.committed',
		]
	) {
		it(`the research application recovers ${boundary} with one capture and one contribution`, async () => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({ database: sql, namespace });
			const client = workflow.client({ store, policy: ResearchPolicy });
			const first = host(namespace, boundary);
			let replacement: Child | undefined;
			try {
				await first.ready();
				const { input, ref } = await research(client);
				const event = await first.event(boundary);
				await first.kill();
				replacement = host(namespace);
				await replacement.ready();
				const value = await client.wait(Acquire, ref, { signal: AbortSignal.timeout(15_000), intervalMs: 25 });
				expect(await sql`select * from captures where scope=${input.scope}`).toHaveLength(1);
				const contributions = await sql`select * from contributions where scope=${input.scope}`;
				expect(contributions).toHaveLength(1);
				expect(contributions[0]!.commit).toBe(value.commit);
				if (boundary === 'research.publication.committed') expect(value.commit).toBe(event.commit);
				const captures =
					await sql`select * from utils_workflow.jobs where namespace=${namespace} and definition->>'id'='fixture.research.capture'`;
				expect(captures).toHaveLength(1);
			} finally {
				await first.close();
				await replacement?.close();
			}
		});
	}

	it('the research application reconstructs a durable timer with no retained process or activity slot', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ResearchPolicy });
		const first = host(namespace);
		let replacement: Child | undefined;
		try {
			await first.ready();
			// Leave startup and publication separate from the due time, including on a busy Docker host.
			const { input, ref } = await research(client, 20_000);
			await client.wait(Acquire, ref, { signal: AbortSignal.timeout(15_000), intervalMs: 25 });
			const timers =
				await sql`select * from utils_workflow.instructions where namespace=${namespace} and type='sleep-until' and outcome is null`;
			expect(timers).toHaveLength(1);
			await first.kill();
			replacement = host(namespace);
			await replacement.ready();
			await until(async () => (await sql`select closed from research where scope=${input.scope}`)[0]!.closed, 30_000);
			const captures = await sql`select * from captures where scope=${input.scope}`;
			expect(captures).toHaveLength(1);
			expect(captures[0]!.body).toBeNull();
			const duplicate = await fetch(
				`http://127.0.0.1:${provider.events.find((entry) => entry.event === 'listening')!.port}/capture`,
				{
					method: 'POST',
					headers: {
						'content-type': 'application/json',
						'idempotency-key': `capture-v1:${input.scope}:${input.research}`,
					},
					body: JSON.stringify(input),
				},
			);
			expect(duplicate.status).toBe(200);
			expect((await duplicate.json()).version).toBe(captures[0]!.version);
			expect((await sql`select body from captures where scope=${input.scope}`)[0]!.body).toBeNull();
			const expiry =
				(await sql`select * from utils_workflow.runs where namespace=${namespace} and definition=${Expire.id}`)[0]!;
			await client.wait(Expire, { id: expiry.id, namespace, scope: input.scope, definition: identity(Expire) }, {
				signal: AbortSignal.timeout(15_000),
			});
		} finally {
			await first.close();
			await replacement?.close();
		}
	});

	it('stopping a status wait leaves work accepted; cancellation before a worker starts stays saved', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const { ref } = await source(client);
		const signal = AbortSignal.abort(new Error('observer ended'));
		await expect(client.wait(Parse, ref, { signal })).rejects.toThrow('observer ended');
		expect((await client.get(Parse, ref)).state).toBe('waiting');
		expect(await client.cancel(ref, 'customer cancelled')).toBe('requested');
		const execution = host(namespace);
		try {
			await execution.ready();
			await until(async () => (await client.get(Parse, ref)).state === 'cancelled');
		} finally {
			await execution.close();
		}
		expect(await client.cancel(ref, 'repeat')).toBe('too_late');
	});

	it('rolls back a write without a valid receipt and returns a prior saved receipt', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const client = workflow.client({ store, policy: ImportPolicy });
		const { input } = await source(client);
		const registration = await store.register('direct', [identity(Parse)], ImportEngine.id, {
			activities: 1,
			activations: 1,
		}, 5000);
		const job = (await store.take(registration, [identity(Parse)]))!;
		const write = { key: 'test-v1', input, result: IdentitySchema };
		await expect(store.transaction(job.claim, write, async (transaction) => {
			await transaction`update sources set verified=true where scope=${input.scope}`;
			return { value: input };
		})).rejects.toMatchObject({ code: 'receipt_return' });
		expect((await sql`select verified from sources where scope=${input.scope}`)[0]!.verified).toBe(false);
		let callbacks = 0;
		for (let pass = 0; pass < 2; pass++) {
			await store.transaction(job.claim, write, async (transaction, receipt) => {
				callbacks++;
				const saved = await receipt.get();
				if (saved) return saved;
				await transaction`update sources set verified=true where scope=${input.scope}`;
				return await receipt.save(input);
			});
		}
		expect(callbacks).toBe(2);
		expect((await store.getReceipt(job.claim, write))!.value).toEqual(input);
		await expect(store.getReceipt(job.claim, { ...write, input: { ...input, revision: 2 } })).rejects.toMatchObject({
			code: 'receipt_conflict',
		});
		await expect(store.getReceipt(undefined, write)).rejects.toMatchObject({ code: 'claim_binding' });
		await expect(store.getReceipt({ ...job.claim }, write)).rejects.toMatchObject({ code: 'claim_binding' });
	});
}
