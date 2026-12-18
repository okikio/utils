import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as workflow from '@okikio/workflow';
import * as postgres from '@okikio/storage/workflow/postgres';
import { fingerprint, identity } from '@okikio/workflow/execution';
import { ImportEngine, ImportPolicy, Parse, Resolution, Resolve } from './scenarios/import.ts';
import { Acquire, Expire, ResearchPolicy } from './scenarios/research.ts';
import { digest } from './scenarios/contracts.ts';
import {
	Child,
	cleanup,
	exits,
	host,
	processes,
	provider,
	research,
	restartProvider,
	source,
	sql,
	until,
} from './recovery-fixture.ts';

/** Register the recovery workers cases in the parent suite. */
export function registerCases() {
	it('an incompatible worker leaves the accepted version available to a live compatible worker', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const client = workflow.client({ store, policy: ImportPolicy });
		const input = { scope: crypto.randomUUID(), source: crypto.randomUUID(), revision: 1, digest: await digest('x') };
		const ref = await client.submit(Resolution, input, { scope: input.scope, key: 'rolling-versions' });
		const current = await store.register('current', [identity(Resolution)], ImportEngine.id, {
			activities: 1,
			activations: 1,
		}, 5000);
		const next = { ...identity(Resolution), version: '2' };
		const newer = await store.register('newer', [next], ImportEngine.id, { activities: 1, activations: 1 }, 5000);
		expect(await store.activate(newer, [next])).toBeUndefined();
		expect((await client.get(Resolution, ref)).state).toBe('ready');
		expect((await store.activate(current, [identity(Resolution)]))!.ref.id).toBe(ref.id);
	});

	it('missing accepted workflow code blocks the run instead of running a newer version', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const client = workflow.client({ store, policy: ImportPolicy });
		const input = { scope: crypto.randomUUID(), source: crypto.randomUUID(), revision: 1, digest: await digest('x') };
		const ref = await client.submit(Resolution, input, { scope: input.scope, key: 'pinned' });
		const registration = await store.register(
			'new-build',
			[{ ...identity(Resolution), version: '2' }],
			ImportEngine.id,
			{
				activities: 1,
				activations: 1,
			},
			5000,
		);
		expect(await store.activate(registration, [{ ...identity(Resolution), version: '2' }])).toBeUndefined();
		expect((await client.get(Resolution, ref)).reason).toBe('missing_version');
		expect(await sql`select * from utils_workflow.jobs where namespace=${store.namespace}`).toHaveLength(0);
	});

	it('a step that exceeds saved-data limits blocks before its activity runs', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const policy = workflow.PolicySchema.parse({
			...ImportPolicy,
			limits: { ...ImportPolicy.limits, historyBytes: 1 },
		});
		const client = workflow.client({ store, policy });
		const input = { scope: crypto.randomUUID(), source: crypto.randomUUID(), revision: 1, digest: await digest('x') };
		const ref = await client.submit(Resolution, input, { scope: input.scope, key: 'history' });
		const execution = host(namespace, '', 'node', { CORE_POLICY: JSON.stringify(policy) });
		try {
			await execution.ready();
			await until(async () => (await client.get(Resolution, ref)).reason === 'history_limit');
		} finally {
			await execution.close();
		}
		expect(await sql`select * from utils_workflow.jobs where namespace=${namespace}`).toHaveLength(0);
		const bounded = workflow.client({
			store,
			policy: { ...ImportPolicy, limits: { ...ImportPolicy.limits, inputBytes: 1 } },
		});
		await expect(bounded.submit(Parse, input, { scope: input.scope, key: 'payload' })).rejects.toMatchObject({
			code: 'payload_limit',
		});
	});

	it('completed results count toward saved-data limits without erasing accepted job evidence', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const input = { scope: crypto.randomUUID(), source: crypto.randomUUID(), revision: 1, digest: await digest('x') };
		const intent = {
			path: '0:batch:0',
			fingerprint: 'bounded-outcome',
			type: 'activity' as const,
			definition: identity(Resolve),
			input: { kind: 'value' as const, value: { ...input, after: 0 } },
		};
		const limit = new TextEncoder().encode(JSON.stringify(intent)).byteLength;
		const policy = workflow.PolicySchema.parse({
			...ImportPolicy,
			limits: { ...ImportPolicy.limits, historyBytes: limit },
		});
		const client = workflow.client({ store, policy });
		const ref = await client.submit(Resolution, input, { scope: input.scope, key: 'outcome-limit' });
		const registration = await store.register('bounded', [identity(Resolution), identity(Resolve)], ImportEngine.id, {
			activities: 1,
			activations: 1,
		}, 5000);
		const activation = (await store.activate(registration, [identity(Resolution)]))!;
		await store.instruction(activation, intent);
		const job = (await store.take(registration, [identity(Resolve)]))!;
		await store.complete(job, {
			type: 'success',
			value: { kind: 'value', value: { status: 'current', after: 0, count: 0, complete: true } },
		}, 'permanent');
		const state = await client.get(Resolution, ref);
		expect(state.reason).toBe('history_limit');
		const instructions = await sql`select * from utils_workflow.instructions where namespace=${store.namespace}`;
		expect(instructions[0]!.bytes).toBe(limit);
		expect(instructions[0]!.outcome).toBeNull();
		const jobs = await sql`select * from utils_workflow.jobs where namespace=${store.namespace}`;
		expect(jobs[0]!.state).toBe('completed');
		expect(jobs[0]!.outcome.type).toBe('success');
		await expect(
			client.repair(ref, { actor: 'test', reason: 'cannot enlarge pinned budget', epoch: state.epoch, attempts: 1 }),
		).rejects.toMatchObject({ code: 'repair_policy' });
	});

	it('namespace and scope isolation apply to inspection, cancellation, and repair', async () => {
		await using a = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		await using b = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const client = workflow.client({ store: a, policy: ImportPolicy });
		const { ref } = await source(client);
		await expect(b.get(ref)).rejects.toMatchObject({ code: 'reference_conflict' });
		await expect(a.cancel({ ...ref, scope: 'another' }, 'forged')).rejects.toMatchObject({
			code: 'reference_conflict',
		});
		await expect(a.repair({ ...ref, scope: 'another' }, { actor: 'test', reason: 'forged', epoch: 1, attempts: 1 }))
			.rejects.toMatchObject({ code: 'reference_conflict' });
	});

	it('readiness requires database access and the receiver; shutdown waits for active cleanup', async () => {
		const namespace = crypto.randomUUID();
		const execution = host(namespace);
		try {
			const origin = await execution.ready();
			expect((await fetch(`${origin}/live`)).status).toBe(200);
			const response = await fetch(`${origin}/ready`);
			const ready = await response.json();
			expect(ready.host.ready).toBe(true);
			expect(ready.providerReady).toBe(true);
		} finally {
			await execution.close();
		}
	});

	it('SIGKILL inside a domain transaction rolls back rows and its unsaved receipt', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const first = host(namespace, 'import.rows.before-commit');
		let replacement: Child | undefined;
		try {
			await first.ready();
			const { input, ref } = await source(client);
			await first.event('import.rows.before-commit');
			await first.kill();
			await until(async () =>
				(await sql`select * from pg_stat_activity where datname=current_database() and state='idle in transaction'`)
					.length === 0
			);
			expect(await sql`select * from source_rows where scope=${input.scope}`).toHaveLength(0);
			expect(await sql`select * from utils_workflow.receipts where namespace=${namespace}`).toHaveLength(0);
			replacement = host(namespace);
			await replacement.ready();
			const result = await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
			expect(result.rows).toBe(2);
		} finally {
			await first.close();
			await replacement?.close();
		}
	});

	it('a saved workflow step creates one job and rejects changed or missing steps during replay', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		// This test drives the store directly, without a worker renewal loop. Keep its permission valid through replay.
		const policy = workflow.PolicySchema.parse({
			...ImportPolicy,
			claims: { ...ImportPolicy.claims, leaseMs: 30_000 },
		});
		const client = workflow.client({ store, policy });
		const input = { scope: crypto.randomUUID(), source: crypto.randomUUID(), revision: 1, digest: await digest('x') };
		const ref = await client.submit(Resolution, input, { scope: input.scope, key: 'intent' });
		const registration = await store.register(
			'activation',
			[identity(Resolution), identity(Resolve)],
			ImportEngine.id,
			{
				activities: 1,
				activations: 1,
			},
			30_000,
		);
		const activation = (await store.activate(registration, [identity(Resolution)]))!;
		const intent = {
			path: '0:batch:0',
			fingerprint: await fingerprint({ input, after: 0 }),
			type: 'activity' as const,
			definition: identity(Resolve),
			input: { kind: 'value' as const, value: { ...input, after: 0 } },
		};
		expect(await store.instruction(activation, intent)).toBeUndefined();
		const first = (await store.take(registration, [identity(Resolve)]))!;
		await store.complete(first, {
			type: 'success',
			value: { kind: 'value', value: { status: 'current', after: 0, count: 0, complete: true } },
		}, 'permanent');
		const replay = (await store.activate(registration, [identity(Resolution)]))!;
		expect((await store.instruction(replay, intent))!.type).toBe('success');
		await expect(store.instruction(replay, { ...intent, fingerprint: 'changed' })).rejects.toMatchObject({
			code: 'replay_conflict',
		});
		await expect(store.finish(replay, { type: 'success', value: { kind: 'undefined' } }, 0)).rejects.toMatchObject({
			code: 'replay_conflict',
		});
		expect(await sql`select * from utils_workflow.jobs where namespace=${store.namespace} and run=${ref.id}`)
			.toHaveLength(1);
	});

	it('SIGTERM drains active cleanup before releasing borrowed clients', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const first = host(namespace, 'import.cleanup');
		let replacement: Child | undefined;
		try {
			const origin = await first.ready();
			const { ref } = await source(client);
			await first.event('import.cleanup');
			first.child.kill('SIGTERM');
			await until(async () => {
				const response = await fetch(`${origin}/ready`);
				await response.body?.cancel();
				return response.status === 503;
			});
			expect(first.child.exitCode).toBeNull();
			expect((await client.get(Parse, ref)).state).toBe('waiting');
			first.child.kill('SIGUSR1');
			const exit = await first.exited;
			expect(exit.code).toBe(0);
			replacement = host(namespace);
			await replacement.ready();
			await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
		} finally {
			await first.close();
			await replacement?.close();
		}
	});

	it('readiness fails and recovers when schema compatibility or the required receiver is unavailable', async () => {
		const installed = (await sql`select version from utils_workflow.version where id`)[0]!.version as number;
		const execution = host(crypto.randomUUID());
		try {
			const origin = await execution.ready();
			await sql`update utils_workflow.version set version=${installed + 1} where id`;
			const incompatible = await fetch(`${origin}/ready`);
			await incompatible.body?.cancel();
			expect(incompatible.status).toBe(503);
			await sql`update utils_workflow.version set version=${installed} where id`;
			const port = provider.events.find((entry) => entry.event === 'listening')!.port;
			await provider.kill();
			const absent = await fetch(`${origin}/ready`);
			await absent.body?.cancel();
			expect(absent.status).toBe(503);
			cleanup.defer(async () => {
				for (const child of processes) child.kill('SIGKILL');
				await Promise.allSettled([...exits]);
			});
			restartProvider(String(port));
			await provider.ready();
			await until(async () => {
				const response = await fetch(`${origin}/ready`);
				await response.body?.cancel();
				return response.status === 200;
			});
		} finally {
			await sql`update utils_workflow.version set version=${installed} where id`;
			await execution.close();
		}
	});

	it('the import application rejects changed source bytes before creating rows or accounts', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const { input, ref } = await source(client);
		await sql`update sources set body='name\nChanged' where scope=${input.scope}`;
		const execution = host(namespace);
		try {
			await execution.ready();
			await expect(client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) })).rejects.toMatchObject({
				code: 'failed',
			});
			expect(await sql`select * from source_rows where scope=${input.scope}`).toHaveLength(0);
			expect(await sql`select * from accounts where scope=${input.scope}`).toHaveLength(0);
		} finally {
			await execution.close();
		}
	});

	it('the import application checks mapping revision inside the guarded batch transaction', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const execution = host(namespace, 'import.batch.before-write');
		try {
			await execution.ready();
			const { input, ref } = await source(client);
			await execution.event('import.batch.before-write');
			await sql`update sources set revision=2 where scope=${input.scope}`;
			execution.child.kill('SIGUSR1');
			const parsed = await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
			const resolved = await client.wait(Resolution, parsed.next!, { signal: AbortSignal.timeout(15_000) });
			expect(resolved.status).toBe('superseded');
			expect(await sql`select * from accounts where scope=${input.scope}`).toHaveLength(0);
			expect(await sql`select * from source_rows where scope=${input.scope}`).toHaveLength(2);
		} finally {
			await execution.close();
		}
	});

	it('a new the research application command retains recipient and contribution identity for the same research', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ResearchPolicy });
		const execution = host(namespace);
		try {
			await execution.ready();
			const { input, ref } = await research(client);
			const first = await client.wait(Acquire, ref, { signal: AbortSignal.timeout(15_000) });
			const again = await client.submit(Acquire, input, { scope: input.scope, key: 'explicit-new-command' });
			const second = await client.wait(Acquire, again, { signal: AbortSignal.timeout(15_000) });
			expect(again.id).not.toBe(ref.id);
			expect(second.commit).toBe(first.commit);
			expect(await sql`select * from captures where scope=${input.scope}`).toHaveLength(1);
			expect(await sql`select * from contributions where scope=${input.scope}`).toHaveLength(1);
		} finally {
			await execution.close();
		}
	});

	it('accepted independent expiry survives a crash before capture and parent cancellation', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ResearchPolicy });
		const first = host(namespace, 'research.capture.before-call');
		let replacement: Child | undefined;
		try {
			await first.ready();
			const { input, ref } = await research(client, 3000);
			await first.event('research.capture.before-call');
			expect(await sql`select * from utils_workflow.runs where namespace=${namespace} and definition=${Expire.id}`)
				.toHaveLength(1);
			await first.kill();
			await client.cancel(ref, 'request withdrawn');
			replacement = host(namespace);
			await replacement.ready();
			await until(async () => (await sql`select closed from research where scope=${input.scope}`)[0]!.closed);
			expect(await sql`select * from captures where scope=${input.scope}`).toHaveLength(0);
			expect((await client.get(Acquire, ref)).state).toBe('cancelled');
		} finally {
			await first.close();
			await replacement?.close();
		}
	});

	for (const boundary of ['research.capture.before-call', 'research.stage.before-write']) {
		it(`grant revocation at ${boundary} prevents subsequent publication`, async () => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({ database: sql, namespace });
			const client = workflow.client({ store, policy: ResearchPolicy });
			const execution = host(namespace, boundary);
			try {
				await execution.ready();
				const { input, ref } = await research(client);
				await execution.event(boundary);
				await sql`update research set closed=true where scope=${input.scope}`;
				execution.child.kill('SIGUSR1');
				await expect(client.wait(Acquire, ref, { signal: AbortSignal.timeout(15_000) })).rejects.toMatchObject({
					code: 'failed',
				});
				expect(await sql`select * from contributions where scope=${input.scope}`).toHaveLength(0);
				if (boundary === 'research.capture.before-call') {
					expect(await sql`select * from captures where scope=${input.scope}`).toHaveLength(0);
				}
			} finally {
				await execution.close();
			}
		});
	}
}
