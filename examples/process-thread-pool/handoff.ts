/** Measure a packing retry on an already-warmed worker while the database stays put. */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import { deepStrictEqual, equal, notEqual, ok } from 'node:assert/strict';
import process from 'node:process';
import postgresjs from 'postgres';
import * as storage from '@okikio/storage/workflow/postgres';
import * as actorStorage from '@okikio/storage/actors/postgres';
import * as workflow from '@okikio/workflow';
import { Packing, Policy } from './order.ts';
import { launch } from './launch.ts';
import { route } from './partition.ts';

async function handoff(url: string, linkDelayMs: number, mode: 'planned' | 'crash') {
	const namespace = `warm-packing-${crypto.randomUUID()}`;
	const db = postgresjs(url, { max: 3, onnotice() {} });
	await using owned = new AsyncDisposableStack();
	owned.defer(() => db.end({ timeout: 2 }));
	await storage.migrate({ database: db });
	await actorStorage.migrate({ database: db });
	const sourceRoute = owned.use(await route(new URL(url), 0));
	const targetRoute = owned.use(await route(new URL(url), linkDelayMs));
	const store = owned.use(storage.open({ database: db, namespace, notifications: false }));
	const client = workflow.client({ store, policy: Policy });
	const orchestrator = owned.use(launch(sourceRoute.url, namespace, 'orchestrator'));
	const actor = owned.use(launch(sourceRoute.url, namespace, 'actor'));
	const first = owned.use(launch(sourceRoute.url, namespace, 'worker', 'pool', 'packing-computed'));
	await Promise.all([orchestrator.event('ready'), actor.event('ready'), first.event('ready')]);
	const firstWarm = await first.event('packing-warm');
	const request = { id: 'warm-order', quantity: 3 };
	const ref = await client.submit(Packing, request, { scope: namespace, key: request.id });
	const interrupted = await first.event('packing-computed');
	equal(interrupted.pid, firstWarm.pid);
	equal(interrupted.thread, firstWarm.thread);

	const replacement = owned.use(launch(targetRoute.url, namespace, 'worker', 'pool'));
	await replacement.event('ready');
	const replacementWarm = await replacement.event('packing-warm');
	notEqual(replacementWarm.pid, firstWarm.pid);
	const queued = await db`select id, generation from utils_workflow.jobs
		where namespace=${namespace} and definition->>'id'='order.pack'`;
	equal(queued.length, 1);
	const before = await db`select key, sequence, status, reply from utils_actors.messages where scope=${namespace}`;
	deepStrictEqual([...before], [{ key: 'warm-order:reserve', sequence: 1, status: 'committed', reply: 7 }]);

	const databaseStart = (await db`select clock_timestamp()::text as started`)[0]?.started;
	ok(typeof databaseStart === 'string');
	const originCycles = sourceRoute.queryCycles();
	const targetCycles = targetRoute.queryCycles();
	const failure = performance.now();
	if (mode === 'planned') first.handoff();
	else equal((await first.kill()).signal, 'SIGKILL');
	const computed = await replacement.event('packing-computed');
	const packedMs = performance.now() - failure;
	equal(computed.pid, replacementWarm.pid);
	equal(computed.thread, replacementWarm.thread);
	ok(computed.thread && computed.thread > 0);
	const result = await client.wait(Packing, ref, { signal: AbortSignal.timeout(15_000) });
	const completeMs = performance.now() - failure;
	const cycles = {
		origin: sourceRoute.queryCycles() - originCycles,
		replacement: targetRoute.queryCycles() - targetCycles,
	};

	deepStrictEqual({ ...result }, { remaining: 7, boxes: 2 });
	equal((await client.submit(Packing, request, { scope: namespace, key: request.id })).id, ref.id);
	const saved = await db`select id, generation, state from utils_workflow.jobs
		where namespace=${namespace} and definition->>'id'='order.pack'`;
	equal(saved.length, 1);
	equal(saved[0]?.id, queued[0]?.id);
	ok(Number(saved[0]?.generation) > Number(queued[0]?.generation));
	equal(saved[0]?.state, 'completed');
	const settled = await db`select (extract(epoch from finished_at - ${databaseStart}::timestamptz) * 1000)::float8 as ms
		from utils_workflow.runs where namespace=${namespace} and id=${ref.id}`;
	const committedMs = settled[0]?.ms;
	ok(typeof committedMs === 'number' && committedMs >= 0);
	const after = await db`select key, sequence, status, reply from utils_actors.messages where scope=${namespace}`;
	deepStrictEqual([...after], [...before]);
	const inventory = await db`select state from utils_actors.actors where scope=${namespace}`;
	deepStrictEqual([...inventory], [{ state: 7 }]);
	if (mode === 'planned') deepStrictEqual(await first.exited, { code: 0, signal: null });
	return { mode, linkDelayMs, packedMs, committedMs, completeMs, cycles, reservations: after.length };
}

const url = process.env.UTILS_TEST_DATABASE_URL;
if (!url) throw new Error('Set UTILS_TEST_DATABASE_URL to a disposable PostgreSQL database.');
const mode = process.env.PACKING_HANDOFF ?? 'crash';
if (mode !== 'planned' && mode !== 'crash') throw new Error('Choose planned or crash handoff.');
const runs = Number(process.env.PACKING_RUNS ?? 1);
const linkDelayMs = Number(process.env.PACKING_ROUTE_DELAY_MS ?? 0);
if (!Number.isSafeInteger(runs) || runs < 1 || runs > 50) throw new RangeError('Choose 1–50 runs.');
if (!Number.isSafeInteger(linkDelayMs) || linkDelayMs < 0 || linkDelayMs > 100) {
	throw new RangeError('Choose 0–100 ms added delay in each direction.');
}
for (let index = 0; index < runs; index++) console.log(JSON.stringify(await handoff(url, linkDelayMs, mode)));
