import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as workflow from '@okikio/workflow';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import { identity } from '@okikio/workflow/execution';
import { ImportEngine, ImportPolicy, Parse, Resolution } from './scenarios/import.ts';
import { IdentitySchema } from './scenarios/contracts.ts';
import { Child, host, source, sql, until } from './recovery-fixture.ts';

/** Register the recovery receipts cases in the parent suite. */
export function registerCases() {
	it('restores receipt application values through an explicit codec after reopening the store', async () => {
		const namespace = crypto.randomUUID();
		await using original = postgres.open({ database: sql, namespace });
		const { input } = await source(workflow.client({ store: original, policy: ImportPolicy }));
		const registration = await original.register('date-original', [identity(Parse)], ImportEngine.id, {
			activities: 1,
			activations: 1,
		}, 5000);
		const job = (await original.take(registration, [identity(Parse)]))!;
		let encodes = 0, decodes = 0;
		const dates = codec.define({
			decode: schema.transform(schema.string(), (value) => {
				decodes++;
				return new Date(value);
			}),
			encode: schema.transform(schema.date(), (value) => {
				encodes++;
				return value.toISOString();
			}),
		});
		const date = new Date('2026-10-31T12:34:56Z');
		const options = { key: 'date-v1', input, result: dates };
		const saved = await original.transaction(job.claim, options, async (transaction, receipt) => {
			await transaction`update sources set verified=true where scope=${input.scope}`;
			return await receipt.save(date);
		});
		expect(saved.value).toEqual(date);
		expect(encodes).toBeGreaterThan(0);
		const persisted =
			(await sql`select value from utils_workflow.receipts where namespace=${namespace} and job=${job.claim.jobId} and key='date-v1'`)[
				0
			]!;
		expect(persisted.value).toEqual({ kind: 'value', value: date.toISOString() });
		await original[Symbol.asyncDispose]();
		// A replacement obtains a fresh claim; the old adapter's opaque permission never transfers.
		await sql`update utils_workflow.jobs set expires=clock_timestamp()-interval '1 second' where namespace=${namespace} and id=${job.claim.jobId}`;
		await using replacement = postgres.open({ database: sql, namespace });
		await replacement.recover(10);
		const current = await replacement.register('date-replacement', [identity(Parse)], ImportEngine.id, {
			activities: 1,
			activations: 1,
		}, 5000);
		const next = await until(async () => await replacement.take(current, [identity(Parse)]));
		const before = decodes;
		const restored = await replacement.getReceipt(next.claim, options);
		expect(restored?.value).toBeInstanceOf(Date);
		expect(restored?.value).toEqual(date);
		expect(decodes).toBeGreaterThan(before);
		const repeated = await replacement.transaction(
			next.claim,
			options,
			async (_tx, receipt) => await receipt.save(date),
		);
		expect(repeated.value).toEqual(date);
		let called = false;
		await expect(
			replacement.transaction(next.claim, {
				...options,
				key: 'one-way',
				result: schema.transform(schema.string(), (value) => new Date(value)),
			}, async (_tx, receipt) => {
				called = true;
				return await receipt.save(date);
			}),
		).rejects.toBeInstanceOf(TypeError);
		expect(called).toBe(false);
	});

	it('a full root queue leaves room for promised follow-up work and exit recording', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const limited = workflow.PolicySchema.parse({
			...ImportPolicy,
			limits: { ...ImportPolicy.limits, pendingRoots: 1 },
		});
		const client = workflow.client({ store, policy: limited });
		const { ref } = await source(client);
		await expect(source(client)).rejects.toMatchObject({ code: 'admission_capacity' });
		const execution = host(namespace, '', 'node', { CORE_POLICY: JSON.stringify(limited) });
		try {
			await execution.ready();
			const value = await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
			await client.wait(Resolution, value.next!, { signal: AbortSignal.timeout(15_000) });
			expect((await client.get(Parse, ref)).state).toBe('completed');
		} finally {
			await execution.close();
		}
	});

	it('runs the same worker source in a fresh Deno process', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const execution = host(namespace, '', 'deno');
		try {
			await execution.ready();
			const { ref } = await source(client);
			const value = await client.wait(Parse, ref, { signal: AbortSignal.timeout(20_000) });
			await client.wait(Resolution, value.next!, { signal: AbortSignal.timeout(20_000) });
		} finally {
			await execution.close();
		}
	});

	it('a replacement invalidates the old worker and concurrent workers cannot take the same job', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const client = workflow.client({ store, policy: ImportPolicy });
		const { input } = await source(client);
		const a = await store.register('a', [identity(Parse)], ImportEngine.id, { activities: 1, activations: 1 }, 5000);
		const b = await store.register('b', [identity(Parse)], ImportEngine.id, { activities: 1, activations: 1 }, 5000);
		const claims = await Promise.all([store.take(a, [identity(Parse)]), store.take(b, [identity(Parse)])]);
		const claimed = claims.filter((entry) => entry !== undefined);
		expect(claimed).toHaveLength(1);
		const job = claimed[0]!;
		await store.register(job.claim.hostId, [identity(Parse)], ImportEngine.id, { activities: 1, activations: 1 }, 5000);
		await expect(store.getReceipt(job.claim, { key: 'fenced', input, result: IdentitySchema })).rejects.toMatchObject({
			code: 'stale_claim',
		});
		await expect(store.complete(job, { type: 'success', value: { kind: 'undefined' } }, 'permanent')).rejects
			.toMatchObject({ code: 'stale_claim' });
	});

	it('a write that locks permission first can commit before cancellation even after its permission expires', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const client = workflow.client({ store, policy: ImportPolicy });
		const { input, ref } = await source(client);
		const registration = await store.register('guard', [identity(Parse)], ImportEngine.id, {
			activities: 1,
			activations: 1,
		}, 5000);
		const job = (await store.take(registration, [identity(Parse)]))!;
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const writing = store.transaction(
			job.claim,
			{ key: 'guard', input, result: IdentitySchema },
			async (transaction, receipt) => {
				entered.resolve();
				await release.promise;
				await transaction`update sources set verified=true where scope=${input.scope}`;
				return await receipt.save(input);
			},
		);
		await entered.promise;
		try {
			await until(async () =>
				(await sql`select expires<=clock_timestamp() as expired from utils_workflow.jobs where namespace=${store.namespace} and id=${job.claim.jobId}`)[
					0
				]!.expired
			);
			const cancellation = client.cancel(ref, 'after guard');
			await until(async () =>
				(await sql`select pid from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like '%"utils_workflow"."runs"%'`)
					.length > 0
			);
			release.resolve();
			await writing;
			expect(await cancellation).toBe('requested');
			expect((await sql`select verified from sources where scope=${input.scope}`)[0]!.verified).toBe(true);
			await expect(store.getReceipt(job.claim, { key: 'guard', input, result: IdentitySchema })).rejects.toMatchObject({
				code: 'stale_claim',
			});
		} finally {
			release.resolve();
			await writing;
		}
	});

	it('cancellation that commits first prevents a later domain write', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const client = workflow.client({ store, policy: ImportPolicy });
		const { input, ref } = await source(client);
		const registration = await store.register('cancel-first', [identity(Parse)], ImportEngine.id, {
			activities: 1,
			activations: 1,
		}, 5000);
		const job = (await store.take(registration, [identity(Parse)]))!;
		await client.cancel(ref, 'first');
		const cancelled =
			await sql`select * from utils_workflow.attempts where namespace=${store.namespace} and job=${job.claim.jobId}`;
		expect(cancelled[0]!.state).toBe('cancelled');
		expect(cancelled[0]!.ended).not.toBeNull();
		await expect(
			store.transaction(
				job.claim,
				{ key: 'cancelled', input, result: IdentitySchema },
				async (transaction, receipt) => {
					await transaction`update sources set verified=true where scope=${input.scope}`;
					return await receipt.save(input);
				},
			),
		).rejects.toMatchObject({ code: 'stale_claim' });
		expect((await sql`select verified from sources where scope=${input.scope}`)[0]!.verified).toBe(false);
	});

	it('receipt validators and callback lifetime reject invalid results without committing writes', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const client = workflow.client({ store, policy: ImportPolicy });
		const { input } = await source(client);
		const registration = await store.register('receipt', [identity(Parse)], ImportEngine.id, {
			activities: 1,
			activations: 1,
		}, 5000);
		const job = (await store.take(registration, [identity(Parse)]))!;
		let escaped: postgres.Receipt<import('./scenarios/contracts.ts').IdentityType> | undefined;
		await expect(
			store.transaction(
				job.claim,
				{ key: 'validation', input, result: IdentitySchema },
				async (transaction, receipt) => {
					escaped = receipt;
					await transaction`update sources set verified=true where scope=${input.scope}`;
					return await receipt.save({ ...input, revision: -1 });
				},
			),
		).rejects.toThrow();
		expect((await sql`select verified from sources where scope=${input.scope}`)[0]!.verified).toBe(false);
		await expect(escaped!.save(input)).rejects.toMatchObject({ code: 'receipt_closed' });
	});

	it('retries a declared transient fault without repeating committed row writes', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const execution = host(namespace, '', 'node', { RETRY_AT: 'import.rows.committed' });
		try {
			await execution.ready();
			const { ref, input } = await source(client);
			const value = await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
			await client.wait(Resolution, value.next!, { signal: AbortSignal.timeout(15_000) });
			expect(await sql`select * from source_rows where scope=${input.scope}`).toHaveLength(2);
			const attempts =
				await sql`select a.* from utils_workflow.attempts a join utils_workflow.jobs j on j.namespace=a.namespace and j.id=a.job where a.namespace=${namespace} and j.definition->>'id'=${Parse.id} order by sequence`;
			expect(attempts).toHaveLength(2);
			expect(attempts[0]!.state).toBe('fault');
			expect(attempts[1]!.state).toBe('success');
		} finally {
			await execution.close();
		}
	});

	it('crashed attempts count toward the saved attempt limit', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const policy = workflow.PolicySchema.parse({
			...ImportPolicy,
			activities: ImportPolicy.activities.map((entry) => ({ ...entry, maxAttempts: 1 })),
		});
		const client = workflow.client({ store, policy });
		const environment = { CORE_POLICY: JSON.stringify(policy) };
		const first = host(namespace, 'import.rows.committed', 'node', environment);
		let replacement: Child | undefined;
		try {
			await first.ready();
			const { ref } = await source(client);
			await first.event('import.rows.committed');
			await first.kill();
			replacement = host(namespace, '', 'node', environment);
			await replacement.ready();
			await until(async () => (await client.get(Parse, ref)).state === 'failed');
			const jobs =
				await sql`select * from utils_workflow.jobs where namespace=${namespace} and definition->>'id'=${Parse.id}`;
			expect(jobs[0]!.sequence).toBe(1);
			expect(jobs[0]!.outcome.code).toBe('abandoned');
		} finally {
			await first.close();
			await replacement?.close();
		}
	});

	it('an uncertain crash result waits for inspection; a recorded retry keeps the same job ID', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const policy = workflow.PolicySchema.parse({
			...ImportPolicy,
			activities: ImportPolicy.activities.map((entry) => ({ ...entry, recovery: 'reconcile' })),
		});
		const client = workflow.client({ store, policy });
		const environment = { CORE_POLICY: JSON.stringify(policy) };
		const first = host(namespace, 'import.rows.committed', 'node', environment);
		let replacement: Child | undefined;
		try {
			await first.ready();
			const { ref } = await source(client);
			const barrier = await first.event('import.rows.committed');
			await first.kill();
			replacement = host(namespace, '', 'node', environment);
			await replacement.ready();
			const state = await until(async () => {
				const state = await client.get(Parse, ref);
				return state.state === 'blocked' && state;
			});
			expect(state.reason).toBe('reconciliation');
			await expect(
				client.repair(ref, {
					actor: 'test',
					reason: 'checked committed row receipt',
					epoch: state.epoch - 1,
					attempts: 1,
				}),
			).rejects.toMatchObject({ code: 'repair_conflict' });
			await client.repair(ref, {
				actor: 'test',
				reason: 'checked committed row receipt',
				epoch: state.epoch,
				attempts: 1,
			});
			const value = await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
			expect(value.status).toBe('verified');
			const job =
				(await sql`select * from utils_workflow.jobs where namespace=${namespace} and id=${barrier.job as string}`)[0]!;
			expect(job.sequence).toBe(2);
			expect(job.generation).toBeGreaterThan(1);
			expect(await sql`select * from utils_workflow.audit where namespace=${namespace} and action='repair'`)
				.toHaveLength(1);
		} finally {
			await first.close();
			await replacement?.close();
		}
	});

	it('crashing after finalizer receipt commit retries finalization without reparsing', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const first = host(namespace, 'exit.committed');
		let replacement: Child | undefined;
		try {
			await first.ready();
			const { ref } = await source(client);
			await first.event('exit.committed');
			await first.kill();
			replacement = host(namespace);
			await replacement.ready();
			await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
			expect(await sql`select * from exits where run=${ref.id}`).toHaveLength(1);
			const job =
				(await sql`select * from utils_workflow.jobs where namespace=${namespace} and run=${ref.id} and path='root'`)[
					0
				]!;
			expect(job.sequence).toBe(1);
		} finally {
			await first.close();
			await replacement?.close();
		}
	});

	it('finalizer failure retains the intended success and repair targets finalization only', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const first = host(namespace, '', 'node', { FAIL_AT: 'exit.before-write' });
		let replacement: Child | undefined;
		try {
			await first.ready();
			const { ref } = await source(client);
			const blocked = await until(async () => {
				const state = await client.get(Parse, ref);
				return state.state === 'blocked' && state;
			});
			expect(blocked.reason).toBe('finalizer_exhausted');
			expect(blocked.exit!.type).toBe('success');
			await first.close();
			await client.repair(ref, { actor: 'test', reason: 'restored exit sink', epoch: blocked.epoch, attempts: 1 });
			replacement = host(namespace);
			await replacement.ready();
			await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
			const jobs = await sql`select * from utils_workflow.jobs where namespace=${namespace} and run=${ref.id}`;
			expect(jobs.find((entry) => entry.path === 'root')!.sequence).toBe(1);
			expect(jobs.find((entry) => entry.finalizer)!.sequence).toBe(2);
		} finally {
			await first.close();
			await replacement?.close();
		}
	});
}
