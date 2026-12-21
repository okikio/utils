/** Measure a packing retry on an already-warmed worker while the database stays put. */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import { deepStrictEqual, equal, notEqual, ok } from 'node:assert/strict';
import process from 'node:process';
import postgresjs from 'postgres';
import * as storage from '@okikio/storage/workflow/postgres';
import * as actorStorage from '@okikio/storage/actors/postgres';
import * as workflow from '@okikio/workflow';
import * as context from '@okikio/context';
import { Packing, Policy } from './order.ts';
import { launch } from './launch.ts';
import { route } from './partition.ts';
import { listen } from './remote.ts';

async function handoff(
	url: string,
	linkDelayMs: number,
	mode: 'planned' | 'crash' | 'stale',
	path: 'compute' | 'database',
	trace: boolean,
	retireOnExit: boolean,
) {
	const namespace = `warm-packing-${crypto.randomUUID()}`;
	const db = postgresjs(url, { max: 3, onnotice() {} });
	await using owned = new AsyncDisposableStack();
	owned.defer(() => db.end({ timeout: 2 }));
	await storage.migrate({ database: db });
	await actorStorage.migrate({ database: db });
	const sourceRoute = owned.use(await route(new URL(url), 0));
	const targetRoute = owned.use(await route(new URL(url), path === 'database' ? linkDelayMs : 0));
	let packingEndpoint: string | undefined;
	if (path === 'compute') {
		const owner = owned.use(context.create({ id: namespace }));
		const host = owned.use(await listen(owner));
		packingEndpoint = owned.use(await route(host.url, linkDelayMs)).url;
	}
	const store = owned.use(storage.open({ database: db, namespace, notifications: false }));
	const client = workflow.client({ store, policy: Policy });
	const orchestrator = owned.use(launch(sourceRoute.url, namespace, 'orchestrator'));
	const actor = owned.use(launch(sourceRoute.url, namespace, 'actor'));
	const first = owned.use(launch(sourceRoute.url, namespace, 'worker', 'pool', 'packing-computed'));
	await Promise.all([orchestrator.event('ready'), actor.event('ready'), first.event('ready')]);
	const { registration } = await first.event('ready');
	ok(registration);
	const firstWarm = await first.event('packing-warm');
	const request = { id: 'warm-order', quantity: 3 };
	const ref = await client.submit(Packing, request, { scope: namespace, key: request.id });
	const interrupted = await first.event('packing-computed');
	equal(interrupted.pid, firstWarm.pid);
	equal(interrupted.thread, firstWarm.thread);

	const statements: string[] = [];
	const replacement = owned.use(launch(targetRoute.url, namespace, 'worker', 'pool', '', undefined, undefined, {
		packingEndpoint,
		sql: trace ? (query) => statements.push(query) : undefined,
	}));
	await replacement.event('ready');
	const replacementWarm = await replacement.event('packing-warm');
	notEqual(replacementWarm.pid, firstWarm.pid);
	const queued = await db`select id, generation, expires::text, host, host_generation from utils_workflow.jobs
		where namespace=${namespace} and definition->>'id'='order.pack'`;
	equal(queued.length, 1);
	equal(queued[0]?.host, registration.id);
	equal(queued[0]?.host_generation, registration.generation);
	const originalExpiry = queued[0]?.expires;
	ok(typeof originalExpiry === 'string');
	const before = await db`select key, sequence, status, reply from utils_actors.messages where scope=${namespace}`;
	deepStrictEqual([...before], [{ key: 'warm-order:reserve', sequence: 1, status: 'committed', reply: 7 }]);

	const databaseStart = (await db`select clock_timestamp()::text as started`)[0]?.started;
	ok(typeof databaseStart === 'string');
	const originCycles = sourceRoute.queryCycles();
	const targetCycles = targetRoute.queryCycles();
	const traceStart = statements.length;
	const failure = performance.now();
	let retiredMs: number | undefined;
	if (mode === 'planned') first.handoff();
	else if (mode === 'crash') {
		equal((await first.kill()).signal, 'SIGKILL');
		if (retireOnExit) {
			// The parent has joined its own child's exit. Silence on a network route cannot supply this evidence.
			await store.leave(registration);
			retiredMs = performance.now() - failure;
		}
	} else {
		// Challenge the write guard with an actual completion from a process still holding the old claim.
		await store.leave(registration);
		first.continue();
		await first.event('stale-completion');
	}
	const computed = await replacement.event('packing-computed');
	const traceComputed = statements.length;
	const cyclesAtComputed = targetRoute.queryCycles() - targetCycles;
	const packedMs = performance.now() - failure;
	equal(computed.pid, replacementWarm.pid);
	equal(computed.thread, replacementWarm.thread);
	ok(computed.thread && computed.thread > 0);
	const result = await client.wait(Packing, ref, { signal: AbortSignal.timeout(15_000) });
	const completeMs = performance.now() - failure;
	const traceComplete = statements.length;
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
	const settled =
		await db`select (extract(epoch from finished_at - ${databaseStart}::timestamptz) * 1000)::float8 as ms,
		finished_at < ${originalExpiry}::timestamptz as before_original_expiry
		from utils_workflow.runs where namespace=${namespace} and id=${ref.id}`;
	const committedMs = settled[0]?.ms;
	ok(typeof committedMs === 'number' && committedMs >= 0);
	const after = await db`select key, sequence, status, reply from utils_actors.messages where scope=${namespace}`;
	deepStrictEqual([...after], [...before]);
	const inventory = await db`select state from utils_actors.actors where scope=${namespace}`;
	deepStrictEqual([...inventory], [{ state: 7 }]);
	if (mode === 'planned') deepStrictEqual(await first.exited, { code: 0, signal: null });
	function count(from: number, to: number) {
		const totals = new Map<string, number>();
		for (const family of statements.slice(from, to)) totals.set(family, (totals.get(family) ?? 0) + 1);
		return Object.fromEntries(totals);
	}
	return {
		mode,
		path,
		linkDelayMs,
		retiredMs,
		beforeOriginalExpiry: settled[0]?.before_original_expiry,
		packedMs,
		committedMs,
		completeMs,
		cycles,
		cyclesAtComputed,
		...(trace
			? { sql: { beforePacking: count(traceStart, traceComputed), afterPacking: count(traceComputed, traceComplete) } }
			: {}),
		reservations: after.length,
	};
}

const url = process.env.UTILS_TEST_DATABASE_URL;
if (!url) throw new Error('Set UTILS_TEST_DATABASE_URL to a disposable PostgreSQL database.');
const mode = process.env.PACKING_HANDOFF ?? 'crash';
if (mode !== 'planned' && mode !== 'crash' && mode !== 'stale') {
	throw new Error('Choose planned, crash, or stale handoff.');
}
const path = process.env.PACKING_HANDOFF_PATH ?? 'compute';
if (path !== 'compute' && path !== 'database') throw new Error('Choose a compute or database route.');
const runs = Number(process.env.PACKING_RUNS ?? 1);
const linkDelayMs = Number(process.env.PACKING_ROUTE_DELAY_MS ?? 0);
if (!Number.isSafeInteger(runs) || runs < 1 || runs > 50) throw new RangeError('Choose 1–50 runs.');
if (!Number.isSafeInteger(linkDelayMs) || linkDelayMs < 0 || linkDelayMs > 100) {
	throw new RangeError('Choose 0–100 ms added delay in each direction.');
}
for (let index = 0; index < runs; index++) {
	console.log(JSON.stringify(
		await handoff(
			url,
			linkDelayMs,
			mode,
			path,
			process.env.PACKING_TRACE_SQL === '1',
			process.env.PACKING_RETIRE_ON_EXIT !== '0',
		),
	));
}
