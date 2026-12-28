import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { encode, identity } from '@okikio/workflow/execution';
import { Engine } from './scenarios/events.ts';
import { Policy, Program, Work } from './scenarios/execution.ts';
import { control, count, fixture, policy, sql, start, stop, success, until } from './operations-fixture.ts';

/** Register the operations subscriptions cases in the parent suite. */
export function registerCases() {
	it('admits a single set of subscribers across concurrent delivery and a replacement worker', async (t) => {
		const selected = workflow.PolicySchema.parse({
			...policy,
			limits: { ...policy.limits, reservedSuccessors: 40 },
			successors: [{ from: Work, choices: [Program], maximum: 2 }],
		});
		const { store, client, host, namespace } = await fixture(t, selected);
		await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'publish' });
		const first = (await store.take(host, [identity(Work)]))!;
		const event = {
			key: 'page:1',
			version: '1',
			targets: [
				{ name: 'search', definition: Program, input: { mode: 'timer', milliseconds: 2 } },
				{ name: 'audit', definition: Program, input: { mode: 'timer', milliseconds: 1 } },
			],
		} as const;
		const [accepted, duplicate] = await Promise.all([
			store.fanout(first.claim, event),
			store.fanout(first.claim, { ...event, targets: [...event.targets].reverse() }),
		]);
		expect(duplicate).toEqual(accepted);
		expect(accepted.map((item) => item.name)).toEqual(['audit', 'search']);
		expect(new Set(accepted.map((item) => item.ref.id)).size).toBe(2);
		for (const { ref } of accepted) {
			expect(ref.namespace).toBe(namespace);
			expect(ref.scope).toBe('ops');
			expect((await client.get(Program, ref)).state).toBe('ready');
		}
		// The producer dies before acknowledging delivery. Recovery grants a new claim for the same job.
		await store.leave(host);
		await store.recover(64);
		const replacement = await store.register('replacement', [identity(Work)], Engine.id, {
			activations: 1,
			activities: 1,
		}, 60_000);
		t.after(() => store.leave(replacement));
		const resumed = await until(() => store.take(replacement, [identity(Work)]));
		await expect(store.fanout(first.claim, event)).rejects.toMatchObject({ code: 'stale_claim' });
		await expect(store.fanout(resumed.claim, { ...event, version: '2' })).rejects.toMatchObject({
			code: 'receipt_conflict',
		});
		await expect(store.fanout(resumed.claim, { ...event, targets: [event.targets[0]] })).rejects.toMatchObject({
			code: 'receipt_conflict',
		});
		await expect(store.fanout(resumed.claim, {
			...event,
			targets: [
				event.targets[0],
				{ ...event.targets[1], input: { mode: 'timer', milliseconds: 3 } },
			],
		})).rejects.toMatchObject({ code: 'receipt_conflict' });
		expect(await store.fanout(resumed.claim, event)).toEqual(accepted);
		await store.complete(resumed, success(1), 'permanent');
		expect((await sql`select count(*)::int as total from utils_workflow.runs where namespace=${namespace}`)[0]!.total)
			.toBe(3);
	});
	it('rolls back all admissions and successor charges when the last subscriber exceeds the limit', async (t) => {
		const selected = workflow.PolicySchema.parse({
			...policy,
			limits: { ...policy.limits, reservedSuccessors: 20 },
			successors: [{ from: Work, choices: [Program], maximum: 1 }],
		});
		const { store, client, host, namespace } = await fixture(t, selected);
		await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'limited' });
		const { claim } = (await store.take(host, [identity(Work)]))!;
		const target = { name: 'audit', definition: Program, input: { mode: 'timer' } } as const;
		const event = { key: 'page:2', version: '1', targets: [target] } as const;
		await expect(store.fanout(undefined, event)).rejects.toMatchObject({ code: 'claim_binding' });
		for (
			const targets of [
				[],
				[target, target],
				Array.from({ length: 17 }, (_, index) => ({ ...target, name: String(index) })),
			]
		) {
			await expect(store.fanout(claim, { ...event, targets })).rejects.toMatchObject({ code: 'fanout_targets' });
		}
		await expect(store.fanout(claim, { ...event, targets: [target, { ...target, name: 'search' }] }))
			.rejects.toMatchObject({ code: 'successor_capacity' });
		expect((await sql`select count(*)::int as total from utils_workflow.runs where namespace=${namespace}`)[0]!.total)
			.toBe(1);
		expect(
			(await sql`select count(*)::int as total from utils_workflow.receipts where namespace=${namespace}`)[0]!.total,
		).toBe(0);
		expect(await store.fanout(claim, event)).toHaveLength(1);
	});
	it('keeps the whole group invisible when its receipt is too large to recover', async (t) => {
		const selected = workflow.PolicySchema.parse({
			...policy,
			limits: { ...policy.limits, reservedSuccessors: 20, resultBytes: 96 },
			successors: [{ from: Work, choices: [Program], maximum: 1 }],
		});
		const { store, client, host, namespace } = await fixture(t, selected);
		await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'small-receipt' });
		const job = (await store.take(host, [identity(Work)]))!;
		await expect(store.fanout(job.claim, {
			key: 'page:3',
			version: '1',
			targets: [{ name: 'audit', definition: Program, input: { mode: 'timer' } }],
		})).rejects.toMatchObject({ code: 'payload_limit' });
		expect((await sql`select count(*)::int as total from utils_workflow.runs where namespace=${namespace}`)[0]!.total)
			.toBe(1);
		expect(
			(await sql`select count(*)::int as total from utils_workflow.receipts where namespace=${namespace}`)[0]!.total,
		).toBe(0);
	});
	it('recovers an abandoned claim while paused but grants no replacement until resumed', async (t) => {
		const { store, client, host } = await fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'abandoned' });
		const abandoned = (await store.take(host, [identity(Work)]))!;
		await client.pause(ref, control(0));
		await store.leave(host);
		await store.recover(64);
		const replacement = await store.register('replacement', [identity(Work)], Engine.id, {
			activations: 1,
			activities: 1,
		}, 60_000);
		t.after(() => store.leave(replacement));
		await expect(store.complete(abandoned, success(1), 'permanent')).rejects.toMatchObject({ code: 'stale_claim' });
		expect(await store.take(replacement, [identity(Work)])).toBeUndefined();
		await client.resume(ref, control(1));
		const resumed = await until(() => store.take(replacement, [identity(Work)]));
		expect(resumed.claim.sequence).toBe(2);
		await store.complete(resumed, success(1), 'permanent');
	});
	it('keeps due timers and event delivery durable while paused without immediate scheduling hints', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		const ref = await client.trigger(Program, { mode: 'timer' }, { scope: 'ops', key: 'timer' });
		const active = (await store.activate(host, [identity(Program)]))!;
		await store.instruction(active, { type: 'sleep', path: '0:', fingerprint: 'timer', delay: 1000 });
		await client.pause(ref, control(0));
		expect(await store.next!()).toBeUndefined();
		await store.send!(ref, 'extra-event', 'before-resume', encode('saved', 1024));
		await until(async () =>
			(await sql`select due<=clock_timestamp() as due from utils_workflow.instructions where namespace=${namespace} and run=${ref.id}`)[
				0
			]!.due as boolean
		);
		await store.recover(64);
		expect((await store.get(ref)).state).toBe('ready');
		expect(await store.activate(host, [identity(Program)])).toBeUndefined();
		expect(await store.next!()).toBeUndefined();
		await client.resume(ref, control(1));
		const resumed = (await store.activate(host, [identity(Program)]))!;
		expect(await store.instruction(resumed, { type: 'sleep', path: '0:', fingerprint: 'timer', delay: 1000 }))
			.toMatchObject({ type: 'success' });
		await store.finish(resumed, success([1]), 1);
	});
	it('runs cleanup and accepts cancellation even when ordinary admissions are paused', async (t) => {
		const selected = workflow.PolicySchema.parse({
			...policy,
			limits: { ...policy.limits, pendingFinalizers: 1 },
			workflows: [{ ...policy.workflows[0]!, requires: ['workflow.cleanup'] }],
		});
		const { store, client, host } = await fixture(t, selected);
		const ref = await client.trigger(Program, { mode: 'timer' }, { scope: 'ops', key: 'cleanup' });
		const active = (await store.activate(host, [identity(Program)]))!;
		await store.instruction(active, {
			type: 'defer',
			path: '0:',
			fingerprint: 'cleanup',
			cleanup: {
				type: 'activity',
				path: 'unused',
				fingerprint: 'cleanup-work',
				definition: identity(Work),
				input: encode({ value: 9 }, 1024),
			},
		}, { park: false });
		await client.pause(ref, control(0));
		await store.finish(active, success([1]), 1);
		expect((await store.get(ref)).state).toBe('settling');
		const cleanup = (await store.take(host, [identity(Work)], true))!;
		expect(cleanup.path).toBe('cleanup:0:');
		await store.complete(
			cleanup,
			{ type: 'fault', code: 'cleanup-test', message: 'Cleanup needs operator repair.' },
			'permanent',
		);
		expect((await store.get(ref)).state).toBe('blocked');
		expect(
			(await sql`select finished_at from utils_workflow.runs where namespace=${ref.namespace} and id=${ref.id}`)[0]!
				.finished_at,
		).toBeNull();
		expect(await store.prune({ limit: 1000 })).toMatchObject({ deleted: 0 });
		await store.repair(ref, { ...control(1), epoch: cleanup.claim.epoch, attempts: 1 });
		const repaired = (await store.take(host, [identity(Work)], true))!;
		await store.complete(repaired, success(9), 'permanent');
		expect((await store.get(ref)).state).toBe('completed');
		const cancelled = await client.trigger(Work, { value: 2 }, { scope: 'ops', key: 'cancel' });
		await client.pause(cancelled, control(0));
		expect(await client.cancel(cancelled, 'Operator cancelled.')).toBe('requested');
		expect((await store.get(cancelled)).state).toBe('cancelled');
	});
	it('keeps failed continuation cleanup blocked after cancellation and rolls over only after repair succeeds', async (t) => {
		const selected = workflow.PolicySchema.parse({
			...policy,
			limits: { ...policy.limits, reservedSuccessors: 1, pendingFinalizers: 2 },
			workflows: [{
				...policy.workflows[0]!,
				maxContinuations: 1,
				requires: ['workflow.cleanup', 'workflow.continue'],
			}],
		});
		const { store, client, host, namespace } = await fixture(t, selected);
		const ref = await client.trigger(Program, { mode: 'timer' }, { scope: 'ops', key: 'continue-cleanup' });
		const active = (await store.activate(host, [identity(Program)]))!;
		await store.instruction(active, {
			type: 'defer',
			path: '0:',
			fingerprint: 'cleanup',
			cleanup: {
				type: 'activity',
				path: 'unused',
				fingerprint: 'cleanup-work',
				definition: identity(Work),
				input: encode({ value: 9 }, 1024),
			},
		}, { park: false });
		await client.pause(ref, control(0));
		await store.continue!(
			active,
			{ path: '1:', fingerprint: 'next-segment', input: encode({ mode: 'timer' }, 1024) },
			2,
		);
		const cleanup = (await store.take(host, [identity(Work)], true))!;
		await store.complete(
			cleanup,
			{ type: 'fault', code: 'cleanup-test', message: 'Cleanup needs repair.' },
			'permanent',
		);
		const blocked = await store.get(ref);
		expect(blocked.state).toBe('blocked');
		expect(await client.cancel(ref, 'Cancellation cannot replace the committed continuation.')).toBe('too_late');
		expect(await store.get(ref)).toEqual(blocked);
		expect(
			(await sql`select continuation,continued_to from utils_workflow.runs where namespace=${namespace} and id=${ref.id}`)[
				0
			],
		).toMatchObject({ continuation: { path: '1:' }, continued_to: null });
		await store.repair(ref, {
			actor: 'operations-test',
			reason: 'Cleanup can retry.',
			epoch: blocked.epoch,
			attempts: 1,
		});
		const retried = (await store.take(host, [identity(Work)], true))!;
		await store.complete(retried, success(9), 'permanent');
		const continued = await store.get(ref);
		expect(continued.state).toBe('continued');
		expect(continued.continuedTo).toBeDefined();
		const next = continued.continuedTo!;
		expect((await store.get(next)).control).toEqual({ paused: true, revision: 1 });
		expect(await store.activate(host, [identity(Program)])).toBeUndefined();
		await client.resume(next, control(1));
		await store.finish((await store.activate(host, [identity(Program)]))!, success([1]), 0);
		expect((await store.get(next)).state).toBe('completed');
	});
	it('preserves a paused timer across SIGKILL and lets unrelated work finish before resume', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const client = workflow.client({ store, policy: Policy });
		let child = await start(namespace);
		try {
			const ref = await client.trigger(Program, { mode: 'timer', milliseconds: 400 }, { scope: 'ops', key: 'crash' });
			await until(async () => (await store.get(ref)).state === 'waiting');
			await client.pause(ref, control(0));
			await stop(child);
			child = await start(namespace);
			const other = await client.trigger(Work, { value: 42 }, { scope: 'ops', key: 'unrelated' });
			expect(await client.wait(Work, other, { signal: AbortSignal.timeout(10_000) })).toBe(42);
			await until(async () => (await store.get(ref)).state === 'ready');
			expect((await store.get(ref)).control).toEqual({ paused: true, revision: 1 });
			await client.resume(ref, control(1));
			expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(10_000) })).toEqual([1]);
		} finally {
			await stop(child);
		}
	});
	it('orders concurrent job and operator events under one run lock and rolls back all history with admission', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		const ref = await client.trigger(Program, { mode: 'parallel' }, { scope: 'ops', key: 'events' });
		const active = (await store.activate(host, [identity(Program)]))!;
		for (let index = 0; index < 2; index++) {
			await store.instruction(active, {
				type: 'activity',
				path: `${index}:`,
				fingerprint: `job:${index}`,
				definition: identity(Work),
				input: encode({ value: index }, 1024),
			}, { park: false });
		}
		await store.park!(active, ['0:', '1:']);
		const [first, second] = await Promise.all([store.take(host, [identity(Work)]), store.take(host, [identity(Work)])]);
		await Promise.all([
			store.complete(first!, success(0), 'permanent'),
			store.complete(second!, success(1), 'permanent'),
			client.pause(ref, control(0)),
		]);
		const events =
			await sql`select sequence,kind,job_id,state from utils_workflow.run_events where namespace=${namespace} and run=${ref.id} order by sequence`;
		expect(events.map((entry) => Number(entry.sequence))).toEqual(events.map((_, index) => index + 1));
		expect(
			events.filter((entry) => entry.kind === 'job' && entry.state === 'completed').map((entry) => entry.job_id).sort(),
		).toEqual([first!.claim.jobId, second!.claim.jobId].sort());
		expect(events.filter((entry) => entry.kind === 'operator')).toHaveLength(1);
		const before = await count(namespace);
		await expect(postgres.begin(sql, async (transaction) => {
			await client.in(transaction).trigger(Work, { value: 1 }, { scope: 'ops', key: 'rollback' });
			throw new Error('Intentional rollback.');
		})).rejects.toThrow('Intentional rollback.');
		expect(await count(namespace)).toBe(before);
	});
	it('rejects oversized repair attribution before changing the epoch or audit history', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'repair-input' });
		const job = (await store.take(host, [identity(Work)]))!;
		await store.complete(job, { type: 'fault', code: 'unknown', message: 'Inspect before repair.' }, 'unknown');
		const before = await store.get(ref), rows = await count(namespace);
		for (
			const attribution of [
				{ actor: 'a'.repeat(257), reason: 'Reviewed.' },
				{ actor: 'operator', reason: 'r'.repeat(2049) },
				{ actor: ' ', reason: 'Reviewed.' },
			]
		) {
			await expect(client.repair(ref, { ...attribution, epoch: before.epoch, attempts: 1 })).rejects.toMatchObject({
				code: 'repair_input',
			});
		}
		expect(await store.get(ref)).toEqual(before);
		expect(await count(namespace)).toBe(rows);
		await client.repair(ref, { actor: 'a'.repeat(256), reason: 'r'.repeat(2048), epoch: before.epoch, attempts: 1 });
		await store.complete((await store.take(host, [identity(Work)]))!, success(1), 'permanent');
		expect((await store.get(ref)).state).toBe('completed');
	});
	it('timestamps accepted progress without letting an old sequence refresh its staleness', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'progress' });
		const job = (await store.take(host, [identity(Work)]))!;
		await store.report!(job.claim, { id: 'operations.progress', key: 'first', value: { count: 1 } }, 1);
		const first =
			(await sql`select reported_at,revision from utils_workflow.progress where namespace=${namespace} and run=${ref.id}`)[
				0
			]!;
		await store.report!(job.claim, { id: 'operations.progress', key: 'old', value: { count: 0 } }, 1);
		expect(
			(await sql`select reported_at,revision from utils_workflow.progress where namespace=${namespace} and run=${ref.id}`)[
				0
			],
		).toEqual(first);
		await store.report!(job.claim, { id: 'operations.progress', key: 'second', value: { count: 2 } }, 2);
		const second =
			(await sql`select reported_at,revision from utils_workflow.progress where namespace=${namespace} and run=${ref.id}`)[
				0
			]!;
		expect((second.reported_at as Date).getTime()).toBeGreaterThanOrEqual((first.reported_at as Date).getTime());
		expect(second.revision).not.toBe(first.revision);
	});
}
