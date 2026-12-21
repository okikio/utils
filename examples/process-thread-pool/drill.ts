/** Own the local role processes and verify each recovery against the saved order and actor rows. */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import { deepStrictEqual, equal, notEqual, ok, rejects } from 'node:assert/strict';
import { fork } from 'node:child_process';
import process from 'node:process';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import * as context from '@okikio/context';
import postgresjs from 'postgres';
import * as storage from '@okikio/storage/workflow/postgres';
import * as actorStore from '@okikio/storage/actors/postgres';
import * as workflow from '@okikio/workflow';
import { Packing, Policy } from './order.ts';

interface Event {
	readonly event: string;
	readonly pid?: number;
	readonly thread?: number;
	readonly sequence?: number;
}

/** A confirmed event or exit lets the drill stop the intended process without a timing guess. */
function launch(url: string, namespace: string, role: string, placement = '', barrier = '') {
	const child = fork(fileURLToPath(new URL('./role.ts', import.meta.url)), [role, placement, barrier], {
		env: { UTILS_TEST_DATABASE_URL: url, PACKING_NAMESPACE: namespace },
		stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
	});
	const events = new Map<string, PromiseWithResolvers<Event>>();
	function notification(name: string) {
		let entry = events.get(name);
		if (entry === undefined) {
			entry = Promise.withResolvers<Event>();
			events.set(name, entry);
		}
		return entry;
	}
	const exited = Promise.withResolvers<{ code: number | null; signal: string | null }>();
	child.once('error', exited.reject);
	child.once('exit', (code, signal) => exited.resolve({ code, signal }));
	void exited.promise.catch(() => {});
	child.on('message', (event: Event) => notification(event.event).resolve(event));
	async function event(name: string): Promise<Event> {
		return await context.observe(
			AbortSignal.timeout(18_000),
			Promise.race([
				notification(name).promise,
				exited.promise.then(({ code, signal }) => {
					throw new Error(`${role}/${placement} exited (${code ?? signal}) before ${name}.`);
				}),
			]),
		);
	}
	async function kill() {
		child.kill('SIGKILL');
		return await exited.promise;
	}
	return {
		event,
		kill,
		exited: exited.promise,
		continue() {
			child.send('continue');
		},
		async [Symbol.asyncDispose]() {
			await kill();
		},
	};
}

export interface DatabaseRestart {
	crash(): Promise<void>;
	start(): Promise<void>;
}

/** The same admitted work runs through fresh roles. All rows are partitioned by the drill's namespace. */
export async function drill(url: string, scenario: 'orchestrator' | 'move' | 'database', restart?: DatabaseRestart) {
	const namespace = `packing-${crypto.randomUUID()}`;
	const database = postgresjs(url, { max: 5, onnotice() {}, connect_timeout: 2 });
	await using cleanup = new AsyncDisposableStack();
	cleanup.defer(() => database.end({ timeout: 2 }));
	await storage.migrate({ database });
	await actorStore.migrate({ database });
	const store = cleanup.use(storage.open({ database, namespace, notifications: false }));
	const client = workflow.client({ store, policy: Policy });
	const begin = performance.now();
	function measure(stage: string, since = begin) {
		console.log(JSON.stringify({ scenario, stage, elapsedMs: Math.round(performance.now() - since) }));
	}
	async function boot(role: string, placement?: string, barrier?: string) {
		const child = cleanup.use(launch(url, namespace, role, placement, barrier));
		await child.event('ready');
		return child;
	}

	let orchestrator = await boot('orchestrator', '', scenario === 'orchestrator' ? 'orchestrator-claimed' : '');
	let actor = await boot('actor', '', scenario === 'move' ? 'actor-claimed' : 'actor-committed');
	const worker = await boot('worker', 'thread', 'reservation-read');
	const request = { id: 'order-712', quantity: 3 };
	const ref = await client.submit(Packing, request, { scope: namespace, key: request.id });
	measure('order accepted');
	if (scenario === 'orchestrator') {
		await orchestrator.event('orchestrator-claimed');
		const lost = performance.now();
		equal((await orchestrator.kill()).signal, 'SIGKILL');
		const instructions = await database`select 1 from utils_workflow.instructions where namespace=${namespace}`;
		equal(instructions.length, 0);
		orchestrator = await boot('orchestrator');
		await actor.event('actor-committed');
		measure('replacement advanced the run after the initial orchestrator died mid-activation', lost);
	}
	if (scenario === 'move') {
		await actor.event('actor-claimed');
		const lost = performance.now();
		equal((await actor.kill()).signal, 'SIGKILL');
		const waiting = await database`select status,reply from utils_actors.messages where scope=${namespace}`;
		deepStrictEqual([...waiting], [{ status: 'pending', reply: null }]);
		actor = await boot('actor', '', 'actor-committed');
		await actor.event('actor-committed');
		measure('replacement actor committed the claimed command after the original actor died', lost);
	}
	await actor.event('actor-committed');
	equal((await worker.event('reservation-read')).sequence, 1);
	const reserved = performance.now();
	await Promise.all([actor.kill(), worker.kill()]);
	measure('actor and activity processes exited after stock commit', reserved);
	actor = await boot('actor');
	const initial = await boot('worker', 'thread', 'packing-computed');
	equal((await initial.event('reservation-read')).sequence, 1);
	const first = await initial.event('packing-computed');
	ok(first.thread && first.thread > 0);
	measure('replacement recovered the original reservation', reserved);

	let finalInterruption = begin;
	if (scenario === 'orchestrator') {
		const lost = finalInterruption = performance.now();
		equal((await orchestrator.kill()).signal, 'SIGKILL');
		// The existing activity process still owns the live thread at this point.
		initial.continue();
		const signal = AbortSignal.timeout(10_000);
		for (;;) {
			const jobs = await database`select state from utils_workflow.jobs where namespace=${namespace}`;
			if (jobs.length === 2 && jobs.every((job) => job.state === 'completed')) break;
			await pause(25, undefined, { signal });
		}
		notEqual((await client.get(Packing, ref)).state, 'completed');
		measure('surviving worker saved packing while orchestrator was down', lost);
		orchestrator = await boot('orchestrator');
		measure('orchestrator replacement registered', lost);
	} else if (scenario === 'move') {
		let lost = performance.now();
		await initial.kill();
		const next = await boot('worker', 'thread-handoff', 'packing-computed');
		const failedThread = await next.event('thread-lost');
		const second = await next.event('packing-computed');
		equal(failedThread.pid, second.pid);
		notEqual(second.pid, first.pid);
		ok(second.thread && second.thread > 0);
		measure('reclaimed packing in a different process and replaced its failed thread in place', lost);
		lost = performance.now();
		await next.kill();
		const thread = await boot('worker', 'thread-exit', 'thread-lost');
		await thread.event('thread-lost');
		await thread.kill();
		measure('observed failed native thread request and exited its worker', lost);
		lost = performance.now();
		const pool = await boot('worker', 'pool-exit', 'pool-lost');
		ok((await pool.event('pool-lost')).pid);
		await pool.kill();
		measure('observed killed pool process and exited its worker', lost);
		lost = performance.now();
		const pooled = await boot('worker', 'pool', 'packing-computed');
		const packed = await pooled.event('packing-computed');
		ok(packed.thread && packed.thread > 0);
		measure('reclaimed packing on a replacement subprocess-owned thread', lost);
		lost = performance.now();
		await pooled.kill();
		await Promise.all([orchestrator.kill(), actor.kill()]);
		const processOnly = await boot('worker', 'process', 'packing-computed');
		const main = await processOnly.event('packing-computed');
		equal(main.thread, 0);
		measure('reclaimed packing on the main thread of a process', lost);
		lost = finalInterruption = performance.now();
		await processOnly.kill();
		actor = await boot('actor');
		orchestrator = await boot('orchestrator');
		const same = await boot('worker', 'process');
		const again = await same.event('packing-computed');
		notEqual(again.pid, main.pid);
		equal(again.thread, 0);
		measure('restarted the same engine and process configuration', lost);
	} else {
		if (!restart) throw new Error('Database recovery requires a drill-owned cluster.');
		const lost = finalInterruption = performance.now();
		await restart.crash();
		await rejects(database`select 1`);
		measure('PostgreSQL crashed and queries failed', lost);
		await Promise.all([orchestrator.kill(), actor.kill(), initial.kill()]);
		await restart.start();
		measure('PostgreSQL restarted on its saved data directory', lost);
		await boot('actor');
		await boot('orchestrator');
		await boot('worker', 'process');
	}

	const result = await client.wait(Packing, ref, { signal: AbortSignal.timeout(18_000) });
	deepStrictEqual({ ...result }, { remaining: 7, boxes: 2 });
	equal((await client.submit(Packing, request, { scope: namespace, key: request.id })).id, ref.id);
	const messages = await database`select sequence,key,status,reply from utils_actors.messages where scope=${namespace}`;
	deepStrictEqual([...messages], [{ sequence: 1, key: 'order-712:reserve', status: 'committed', reply: 7 }]);
	const states = await database`select state from utils_actors.actors where scope=${namespace}`;
	deepStrictEqual([...states], [{ state: 7 }]);
	measure('order completed and database confirms one reservation', finalInterruption);
	return { id: ref.id, namespace, remaining: result.remaining, boxes: result.boxes };
}

if (import.meta.main) {
	const url = process.env.UTILS_TEST_DATABASE_URL;
	if (!url) throw new Error('Set UTILS_TEST_DATABASE_URL to a disposable PostgreSQL database.');
	for (const scenario of ['orchestrator', 'move'] as const) console.log(await drill(url, scenario));
}
