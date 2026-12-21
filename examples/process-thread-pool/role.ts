/** Run an independently replaceable actor, workflow orchestrator, or activity worker. */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import process from 'node:process';
import { setTimeout as pause } from 'node:timers/promises';
import { threadId } from 'node:worker_threads';
import postgresjs from 'postgres';
import * as activity from '@okikio/activity';
import * as resource from '@okikio/capability/resource';
import * as context from '@okikio/context';
import * as pools from '@okikio/pool';
import * as native from '@okikio/runtime/node/worker';
import * as actorStore from '@okikio/storage/actors/postgres';
import * as storage from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import type { HostType } from '@okikio/workflow';
import * as actors from '@okikio/workflow/actors';
import { open, waitFor } from './client.ts';
import { Local, Plan, Policy, program, Reserve, Stock } from './order.ts';
import { planner } from './protocol.ts';
import { boxes } from './packing.ts';
import { ipfs } from './artifacts.ts';
import * as remote from './remote.ts';

const [role, requestedPlacement = 'pool', barrier = ''] = process.argv.slice(2);
const placement = requestedPlacement || 'pool';
const url = process.env.UTILS_TEST_DATABASE_URL;
const namespace = process.env.PACKING_NAMESPACE;
if (!url || !namespace) throw new Error('Set a disposable database URL and a PACKING_NAMESPACE.');
const database = postgresjs(url, {
	max: 5,
	onnotice() {},
	connect_timeout: 2,
	debug: process.env.PACKING_TRACE_SQL === '1'
		? (_connection, sql) => {
			// Report the statement family only. Values and raw SQL stay on the database client.
			const shape = sql.replaceAll('"', '').toLowerCase().trim();
			const operation = shape.match(/^\w+/u)?.[0] ?? 'other';
			const table = shape.match(/\butils_(?:workflow|actors)\.(\w+)/u)?.[1];
			process.send?.({ event: 'sql', query: table === undefined ? operation : `${operation} ${table}` });
		}
		: false,
});
await using cleanup = new AsyncDisposableStack();
cleanup.defer(() => database.end({ timeout: 2 }));
if (!['pool', 'process', 'thread', 'thread-exit', 'thread-handoff', 'pool-exit'].includes(placement)) {
	throw new Error('Unknown packing placement.');
}
const stop = new AbortController();
process.once('SIGTERM', () => stop.abort());
if (process.send) process.once('disconnect', () => stop.abort());
await using owner = context.create({ id: crypto.randomUUID(), signal: stop.signal });

/** A stopped worker can ask the durable engine to retry this pure packing attempt. */
class PackingMoved extends Error {}

/** Hold only at an explicitly named drill event. Manual roles can continue with SIGUSR2. */
async function report(event: string, data: object = {}, signal = owner.signal) {
	const gate = Promise.withResolvers<void>();
	const release = (message: unknown) => {
		if (message === 'continue') gate.resolve();
		if (message === 'handoff' && event === 'packing-computed' && placement === 'pool') {
			// Stop accepting new claims before returning this attempt as retryable.
			stop.abort();
			gate.reject(new PackingMoved('Packing moved to another worker.'));
		}
	};
	const resume = () => gate.resolve();
	const holding = event === barrier;
	if (holding) {
		if (process.send) process.on('message', release);
		else process.on('SIGUSR2', resume);
	}
	try {
		if (process.send) process.send({ event, ...data });
		else console.log(JSON.stringify({ event, ...data }));
		if (holding) await context.observe(signal, gate.promise);
	} finally {
		if (holding) {
			process.off('message', release);
			process.off('SIGUSR2', resume);
		}
	}
}

if (role === 'prepare') {
	await storage.migrate({ database });
	await actorStore.migrate({ database });
} else if (role === 'actor') {
	const store = actorStore.open({ database });
	const observed = {
		...store,
		async take(...input: Parameters<typeof store.take>) {
			const claim = await store.take(...input);
			if (claim && barrier === 'actor-claimed') await report('actor-claimed');
			return claim;
		},
	};
	await database`select 1`;
	await report('ready');
	while (!owner.signal.aborted) {
		try {
			const turn = await actors.step(Stock, { scope: namespace, store: observed, leaseMs: 800 });
			if (turn.type === 'committed') await report('actor-committed');
			else await pause(25);
		} catch (error) {
			if (owner.signal.aborted) break;
			const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
			if (
				!/^(?:CONNECTION_(?:CLOSED|DESTROYED|ENDED)|CONNECT_TIMEOUT|ECONNREFUSED|ECONNRESET|57P0[123])$/u.test(code)
			) {
				throw error;
			}
			await pause(100);
		}
	}
} else if (role === 'orchestrator' || role === 'worker') {
	await using store = storage.open({ database, namespace, notifications: false });
	let registration: HostType | undefined;
	const register = store.register.bind(store);
	store.register = async (...input) => {
		registration = await register(...input);
		return registration;
	};
	const inventory = actors.open(Stock, { store: actorStore.open({ database }), scope: namespace, id: 'sku-9' });
	// A healthy worker keeps one warmed subprocess and its thread across Activity attempts.
	const packingEndpoint = process.env.PACKING_ENDPOINT;
	await using packing = role === 'worker' && placement === 'pool' && packingEndpoint === undefined
		? await pools.create({
			ctx: owner,
			minimum: 1,
			maximum: 1,
			maximumWaiting: 0,
			async create(ctx) {
				await using setup = new AsyncDisposableStack();
				const child = setup.use(await open(owner));
				const reply = await child.transport.request(ctx, { type: 'plan', input: { quantity: 1 } });
				if (reply.type !== 'planned') throw new Error('The packing pool did not warm up.');
				await report('packing-warm', reply.plan, ctx.signal);
				const owned = setup.move();
				return { child, close: () => owned.disposeAsync() };
			},
			async close(value) {
				await value.close();
			},
		})
		: undefined;
	if (packingEndpoint !== undefined) {
		const warm = await remote.request(packingEndpoint, { quantity: 1 }, AbortSignal.timeout(5000));
		await report('packing-warm', warm);
	}
	const reserve = activity.implement(Reserve, {
		async run(ctx) {
			const ticket = await inventory.submit(ctx.input.quantity, { key: `${ctx.input.id}:reserve` });
			const result = await inventory.wait(ticket, { signal: ctx.signal, intervalMs: 25 });
			if (result.type !== 'committed') throw new Error(`Reservation is ${result.type}.`);
			await report('reservation-read', { sequence: ticket.sequence }, ctx.signal);
			return result.reply;
		},
	});
	const plan = activity.implement(Plan, {
		async run(ctx) {
			const input = ctx.input.quote === undefined
				? { quantity: ctx.input.quantity }
				: { quantity: ctx.input.quantity, itemsPerBox: ctx.input.quote.itemsPerBox };
			const quote = ctx.input.quote;
			const endpoint = process.env.PACKING_IPFS_RPC;
			let artifactReadMs: number | undefined;
			if (quote?.artifact !== undefined) {
				if (endpoint === undefined) throw new Error('Set PACKING_IPFS_RPC to read this saved quote artifact.');
				const started = performance.now();
				const bytes = await ipfs(new URL(endpoint)).get(quote.artifact, ctx.signal);
				artifactReadMs = performance.now() - started;
				const expected = JSON.stringify({
					revision: quote.revision,
					observedAt: quote.observedAt,
					itemsPerBox: quote.itemsPerBox,
				});
				if (new TextDecoder().decode(bytes) !== expected) throw new Error('Saved quote and IPFS artifact differ.');
			}
			const observedInputs = {
				artifactReadMs,
				quote: ctx.input.quote,
				observedAt: new Date().toISOString(),
				workerItemsPerBox: process.env.PACKING_ITEMS_PER_BOX,
			};
			if (placement === 'process') {
				await report('packing-computed', { pid: process.pid, thread: threadId, ...observedInputs }, ctx.signal);
				return boxes(input.quantity, input.itemsPerBox);
			}
			if (placement === 'thread' || placement === 'thread-exit' || placement === 'thread-handoff') {
				if (placement !== 'thread') {
					await using crashing = native.open(owner, {
						module: new URL('./thread.ts', import.meta.url),
						protocol: planner,
						thread: { env: { PACKING_EXIT_THREAD: '1' } },
					});
					try {
						await crashing.request(ctx, input);
						throw new Error('Expected the thread to stop while answering the request.');
					} catch (error) {
						if (
							!(error instanceof Error) ||
							!['WorkerStoppedError', 'WorkerFaultError', 'ThreadExitedError'].includes(error.name)
						) throw error;
						await report('thread-lost', { pid: process.pid }, ctx.signal);
						if (placement === 'thread-exit') throw error;
					}
				}
				await using thread = native.open(owner, {
					module: new URL('./thread.ts', import.meta.url),
					protocol: planner,
					thread: { env: {} },
				});
				const result = await thread.request(ctx, input);
				await report('packing-computed', { ...result, ...observedInputs }, ctx.signal);
				return result.boxes;
			}
			if (placement === 'pool-exit') {
				await using child = await open(owner);
				const pending = child.transport.request(ctx, { type: 'plan', input, hold: 'packing' });
				const failure = pending.then(() => undefined, (error: unknown) => error);
				await waitFor(ctx, child.transport, (state) => state.held === 1);
				child.handle.signal('SIGKILL');
				const exit = await child.handle.wait();
				const error = await failure;
				if (exit.signal !== 'SIGKILL' || !error) throw new Error('Expected packing subprocess to be lost.');
				await report('pool-lost', { pid: child.handle.pid }, ctx.signal);
				throw error;
			}
			if (packingEndpoint !== undefined) {
				const result = await remote.request(packingEndpoint, input, ctx.signal);
				await report('packing-computed', { ...result, ...observedInputs }, ctx.signal);
				return result.boxes;
			}
			if (!packing) throw new Error('A packing worker needs a subprocess pool.');
			await using lease = await packing.acquire(ctx);
			let result;
			try {
				result = await lease.value.child.transport.request(ctx, { type: 'plan', input });
			} catch (error) {
				if (!ctx.signal.aborted) lease.invalidate(error);
				throw error;
			}
			if (result.type !== 'planned') throw new Error('Packing subprocess is busy.');
			await report('packing-computed', { ...result.plan, ...observedInputs }, ctx.signal);
			return result.plan.boxes;
		},
	});
	await using resources = resource.create(resource.implementations(), { ctx: owner, host: {} });
	if (barrier === 'orchestrator-claimed') {
		// Keep the store instance so the worker can still use its atomic park and verification methods.
		const activate = store.activate.bind(store);
		store.activate = async (...input) => {
			const activation = await activate(...input);
			if (activation) await report('orchestrator-claimed');
			return activation;
		};
	}
	if (barrier === 'packing-computed') {
		const complete = store.complete.bind(store);
		store.complete = async (...input) => {
			try {
				await complete(...input);
			} catch (error) {
				if (error instanceof workflow.ExecutionError && error.code === 'stale_claim') {
					await report('stale-completion');
				}
				throw error;
			}
		};
	}
	await using worker = await workflow.serve({
		store,
		resources,
		engine: Local,
		policies: [Policy],
		activities: role === 'worker' ? [reserve, plan] : [],
		workflows: role === 'orchestrator' ? [program] : [],
		hostId: owner.id,
		shutdown: stop.signal,
		pollIntervalMs: 50,
		capacity: { activations: 1, activities: 1, finalizers: 1, control: 1 },
		classify(reason) {
			if (reason instanceof PackingMoved) return 'transient';
			const error = reason instanceof Error ? reason.name : '';
			return ['ChannelClosedError', 'WorkerStoppedError', 'WorkerFaultError', 'ThreadExitedError'].includes(error)
				? 'transient'
				: 'permanent';
		},
	});
	await report('ready', { pid: process.pid, registration });
	await worker.closed;
	if (process.connected) process.disconnect?.();
} else {
	throw new Error('Choose prepare, orchestrator, worker, or actor.');
}
