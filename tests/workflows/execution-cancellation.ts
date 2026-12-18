import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { encode, fingerprint, identity } from '@okikio/workflow/execution';
import { Approved, Engine } from './scenarios/events.ts';
import { Policy, Program, Work } from './scenarios/execution.ts';
import { kill, runLocal, sql, start, until } from './execution-fixture.ts';

/** Register the execution cancellation cases in the parent suite. */
export function registerCases() {
	for (const inactive of ['cancelled', 'blocked'] as const) {
		it(`keeps ${inactive} timers from consuming the bounded recovery scan`, async () => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({ database: sql, namespace, notifications: false });
			const policy = workflow.PolicySchema.parse({
				...Policy,
				limits: { ...Policy.limits, pendingRoots: 70 },
				claims: { ...Policy.claims, leaseMs: 10_000 },
			});
			const client = workflow.client({ store, policy });
			const host = await store.register('timer-recovery', [identity(Program)], Engine.id, {
				activations: 70,
				activities: 1,
			}, 60_000);
			const accepted: workflow.ActivationType[] = [];
			// Keep 64 retained waits ahead of a live timer in the scan's actual UUID order.
			// The normal worker uses this batch size. All requests use the public store contract.
			for (let index = 0; index < 65; index++) {
				await client.trigger(Program, { mode: 'timer' }, { scope: 'recovery', key: `timer:${index}` });
				const activation = (await store.activate(host, [identity(Program)]))!;
				accepted.push(activation);
				await store.instruction(activation, {
					type: 'sleep',
					path: '0:',
					fingerprint: 'recovery-timer',
					delay: 500,
				}, { park: false });
			}
			accepted.sort((left, right) => left.ref.id.localeCompare(right.ref.id));
			for (const activation of accepted.slice(0, 64)) {
				if (inactive === 'cancelled') await client.cancel(activation.ref, 'Fixture cancellation.');
				else await store.block(activation, 'fixture_blocked');
			}
			const live = accepted[64]!;
			await store.park!(live, ['0:']);
			await until(async () => {
				const rows =
					await sql`select path from utils_workflow.instructions where namespace=${namespace} and due<=clock_timestamp()`;
				return rows.length === 65;
			});
			await store.recover(64);
			expect((await client.get(Program, live.ref)).state).toBe('ready');
			// Inactive history remains inspectable; recovery must filter it rather than delete it.
			expect(await sql`select path from utils_workflow.instructions where namespace=${namespace} and outcome is null`)
				.toHaveLength(64);
			expect((await client.get(Program, accepted[0]!.ref)).state).toBe(inactive);
			await store.leave(host);
		});
	}
	it('keeps blocked jobs from consuming the bounded recovery scan', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const policy = workflow.PolicySchema.parse({
			...Policy,
			limits: { ...Policy.limits, pendingRoots: 70 },
			claims: { ...Policy.claims, leaseMs: 1000 },
		});
		const client = workflow.client({ store, policy });
		const host = await store.register('job-recovery', [identity(Program), identity(Work)], Engine.id, {
			activations: 1,
			activities: 70,
		}, 60_000);
		let live: workflow.JobType | undefined;
		for (let index = 0; index < 65; index++) {
			await client.trigger(Program, { mode: 'parallel' }, { scope: 'recovery', key: `job:${index}` });
			const activation = (await store.activate(host, [identity(Program)]))!;
			await store.instruction(activation, {
				type: 'activity',
				path: '0:',
				fingerprint: 'recovery-job',
				definition: identity(Work),
				input: encode({ value: 1 }, policy.limits.inputBytes),
			}, { park: false });
			const job = (await store.take(host, [identity(Work)]))!;
			if (index < 64) await store.block(activation, 'fixture_blocked');
			else {
				live = job;
				await store.park!(activation, ['0:']);
			}
		}
		await until(async () => {
			const rows =
				await sql`select id from utils_workflow.jobs where namespace=${namespace} and expires<=clock_timestamp()`;
			return rows.length === 65;
		});
		await store.recover(64);
		expect(
			(await sql`select state from utils_workflow.jobs where namespace=${namespace} and id=${live!.claim.jobId}`)[0]!
				.state,
		).toBe('ready');
		expect(await sql`select id from utils_workflow.jobs where namespace=${namespace} and state='claimed'`).toHaveLength(
			64,
		);
		await store.leave(host);
	});
	it('keeps cancelled child waits from consuming the bounded recovery scan', async () => {
		const Child = workflow.define({
			id: 'recovery.child',
			version: '1',
			input: Work.input,
			result: Work.result,
		});
		const Parent = workflow.define({
			id: 'recovery.parent',
			version: '1',
			input: Work.input,
			result: Work.result,
			workflows: [Child],
		});
		const policy = workflow.PolicySchema.parse({
			...Policy,
			limits: { ...Policy.limits, pendingRoots: 70, pendingChildren: 70 },
			claims: { ...Policy.claims, leaseMs: 10_000 },
			activities: [],
			workflows: [{
				definition: Parent,
				maxInstructions: 10,
				maximumChildren: 1,
				children: [{ definition: Child, maximum: 1 }],
				requires: ['workflow.children'],
			}, { definition: Child, maxInstructions: 1, requires: [] }],
		});
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const client = workflow.client({ store, policy });
		const host = await store.register('child-recovery', [identity(Parent), identity(Child)], Engine.id, {
			activations: 70,
			activities: 1,
		}, 60_000);
		const accepted: workflow.ActivationType[] = [];
		for (let index = 0; index < 65; index++) {
			await client.trigger(Parent, { value: 1 }, { scope: 'recovery', key: `parent:${index}` });
			const parent = (await store.activate(host, [identity(Parent)]))!;
			accepted.push(parent);
			await store.instruction(parent, {
				type: 'child-workflow',
				path: '0:',
				fingerprint: 'recovery-child',
				definition: identity(Child),
				input: encode({ value: 1 }, policy.limits.inputBytes),
			}, { park: false });
			const child = (await store.activate(host, [identity(Child)]))!;
			await store.finish(child, { type: 'success', value: encode(7, policy.limits.resultBytes) }, 0);
		}
		accepted.sort((left, right) => left.ref.id.localeCompare(right.ref.id));
		for (const parent of accepted.slice(0, 64)) await client.cancel(parent.ref, 'Fixture cancellation.');
		const live = accepted[64]!;
		await store.park!(live, ['0:']);
		await store.recover(64);
		expect((await client.get(Parent, live.ref)).state).toBe('ready');
		const outcomes =
			await sql`select outcome from utils_workflow.instructions where namespace=${namespace} and run=${live.ref.id}`;
		expect(outcomes[0]!.outcome).toEqual({ type: 'success', value: { kind: 'value', value: 7 } });
		await store.leave(host);
	});
	for (
		const [mode, expected] of [
			['parallel', [1, 2]],
			['map', [1, 2, 3, 4]],
			['settle', [1, 2]],
			['retry', [3]],
			['race', [2]],
			['timer', [1]],
			['until', [1]],
		] as const
	) {
		it(`runs the same ${mode} program locally and in a separate process`, async () => {
			expect(await runLocal(mode)).toEqual(expected);
			const namespace = crypto.randomUUID();
			await using store = postgres.open({ database: sql, namespace });
			const client = workflow.client({ store, policy: Policy });
			const child = await start(namespace);
			const ref = await client.submit(Program, { mode }, { scope: 'imports', key: mode });
			expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(10_000) })).toEqual(expected);
			if (mode === 'retry') {
				expect(await sql`select id from utils_workflow.jobs where namespace=${namespace}`).toHaveLength(3);
			}
			if (mode === 'race') {
				const rows =
					await sql`select state from utils_workflow.jobs where namespace=${namespace} and input->'value'->>'hold'='true'`;
				expect(rows[0]?.state).toBe('failed');
			}
			await kill(child);
		});
	}
	it('saves both parallel waits, survives a hard kill, and wakes a fresh worker without live waiters', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: Policy });
		const ref = await client.submit(Program, { mode: 'events' }, { scope: 'research', key: 'approval' });
		const first = await start(namespace);
		await until(async () => {
			const rows =
				await sql`select path from utils_workflow.instructions where namespace=${namespace} and type='wait-event'`;
			return rows.length === 2 && (await client.get(Program, ref)).state === 'waiting';
		});
		await kill(first);
		await client.send(ref, Approved, '1', { key: 'first' });
		const next = await start(namespace);
		await client.send(ref, Approved, '2', { key: 'second' });
		expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(10_000) })).toEqual([1, 2]);
		await kill(next);
	});
	it('blocks a replacement that removes a saved step inside a parallel branch', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: Policy });
		const ref = await client.submit(Program, { mode: 'nested' }, { scope: 'imports', key: 'changed' });
		const first = await start(namespace);
		await until(async () => {
			const steps =
				await sql`select path from utils_workflow.instructions where namespace=${namespace} and type='wait-event'`;
			return steps.length === 1 && (await client.get(Program, ref)).state === 'waiting';
		});
		await kill(first);
		// Restarting a worker does not resume dormant work. Its saved event makes this run ready.
		await client.send(ref, Approved, '1', { key: 'nested' });
		const next = await start(namespace, { short: true });
		const snapshot = await until(async () => {
			const saved = await client.get(Program, ref);
			return saved.state === 'blocked' ? saved : false;
		});
		expect(snapshot.reason).toBe('replay_conflict');
		await kill(next);
	});
	it('admits only two unfinished mapped branches and fills a released branch position', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: Policy });
		const ref = await client.submit(Program, { mode: 'capacity' }, { scope: 'research', key: 'capacity' });
		const child = await start(namespace);
		await until(async () => (await client.get(Program, ref)).state === 'waiting');
		const initial =
			await sql`select event_key from utils_workflow.instructions where namespace=${namespace} and type='wait-event'`;
		expect(initial).toHaveLength(2);
		const key = initial[0]!.event_key as string;
		await client.send(ref, Approved, key.split(':')[1]!, { key });
		const all = await until(async () => {
			const rows =
				await sql`select event_key from utils_workflow.instructions where namespace=${namespace} and type='wait-event'`;
			return rows.length === 3 ? rows : false;
		});
		for (const row of all) {
			const key = row.event_key as string;
			await client.send(ref, Approved, key.split(':')[1]!, { key });
		}
		try {
			expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(10_000) })).toEqual([1, 2, 3]);
		} catch (cause) {
			const run = await client.get(Program, ref);
			const steps =
				await sql`select path,parent,type,outcome from utils_workflow.instructions where namespace=${namespace}`;
			throw new Error(`Mapped waits did not finish: ${JSON.stringify({ run, steps })}`, { cause });
		}
		await kill(child);
	});

	for (const mode of ['timer', 'until'] as const) {
		it(`keeps the original ${mode} deadline when its worker is killed and replaced`, async () => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({ database: sql, namespace });
			const client = workflow.client({ store, policy: Policy });
			const ref = await client.submit(Program, {
				mode,
				milliseconds: 2500,
				until: Temporal.Now.instant().add({ milliseconds: 2500 }).toString(),
			}, { scope: 'imports', key: mode });
			const type = mode === 'timer' ? 'sleep' : 'sleep-until';
			const first = await start(namespace);
			const due = await until(async () =>
				(await sql`select due from utils_workflow.instructions where namespace=${namespace} and type=${type}`)[0]
					?.due as
						| Date
						| undefined
			);
			await kill(first);
			const next = await start(namespace);
			expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(10_000) })).toEqual([1]);
			const rows = await sql`select due from utils_workflow.instructions where namespace=${namespace} and type=${type}`;
			expect(rows).toHaveLength(1);
			expect((rows[0]!.due as Date).toISOString()).toBe(due.toISOString());
			await kill(next);
		});
	}
	it('scans saved work when notifications are disabled', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: Policy });
		const child = await start(namespace, { notifications: false, poll: 100 });
		const ref = await client.submit(Program, { mode: 'parallel' }, { scope: 'imports', key: 'poll' });
		expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(10_000) })).toEqual([1, 2]);
		await kill(child);
	});
	it('recovers an interrupted branch without repeating a completed sibling', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: Policy });
		const ref = await client.submit(Program, { mode: 'recover' }, { scope: 'imports', key: 'batches' });
		const first = await start(namespace);
		await until(async () => {
			const rows = await sql`select state from utils_workflow.jobs where namespace=${namespace}`;
			return rows.some((row) => row.state === 'claimed') && rows.some((row) => row.state === 'completed');
		});
		await kill(first);
		const next = await start(namespace);
		expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(10_000) })).toEqual([1, 2]);
		const attempts =
			await sql`select j.input,a.sequence,a.state from utils_workflow.jobs j join utils_workflow.attempts a on a.namespace=j.namespace and a.job=j.id where j.namespace=${namespace}`;
		expect(attempts.filter((row) => row.input.value.value === 2)).toHaveLength(1);
		expect(attempts.filter((row) => row.input.value.value === 1).map((row) => row.state).sort()).toEqual([
			'abandoned',
			'success',
		]);
		await kill(next);
	});
	it('retains a completion that commits after the scan and before parking', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: Policy });
		const ref = await client.submit(Program, { mode: 'parallel' }, { scope: 'imports', key: 'park' });
		const host = await store.register('manual', [identity(Program), identity(Work)], Engine.id, {
			activations: 1,
			activities: 1,
		}, 15_000);
		const activation = (await store.activate(host, [identity(Program)]))!;
		const intent = {
			type: 'activity' as const,
			path: '0:',
			definition: identity(Work),
			input: encode({ value: 1 }, 1024),
			fingerprint: await fingerprint('one'),
		};
		expect(await store.instruction(activation, intent, { park: false })).toBeUndefined();
		const job = (await store.take(host, [identity(Work)]))!;
		await store.complete(job, { type: 'success', value: encode(1, 1024) }, 'permanent');
		await store.park!(activation, [intent.path]);
		expect((await store.get(ref)).state).toBe('ready');
		await store.leave(host);
	});
	it('fails fast and revokes unfinished siblings without leaving expired jobs to scan forever', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: Policy });
		const child = await start(namespace);
		const ref = await client.submit(Program, { mode: 'fail-fast' }, { scope: 'imports', key: 'failure' });
		await until(async () => (await client.get(Program, ref)).state === 'failed');
		expect(await sql`select id from utils_workflow.jobs where namespace=${namespace} and state in ('ready','claimed')`)
			.toHaveLength(0);
		expect(await store.next!()).toBeUndefined();
		await kill(child);
	});
	it('rescans saved work after the notification connection is lost', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: Policy });
		const child = await start(namespace);
		const listener = await until(async () =>
			(await sql`select pid from pg_stat_activity where application_name=${namespace} and lower(query) like 'listen %'`)[
				0
			]
		);
		await sql`select pg_terminate_backend(${listener.pid})`;
		const ref = await client.submit(Program, { mode: 'parallel' }, { scope: 'imports', key: 'reconnect' });
		expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(10_000) })).toEqual([1, 2]);
		await until(async () =>
			(await sql`select pid from pg_stat_activity where application_name=${namespace} and lower(query) like 'listen %' and pid<>${listener.pid}`)[
				0
			]
		);
		await kill(child);
	});
}
