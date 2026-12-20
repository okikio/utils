/** The subprocess owns its threads, admission limit, and shutdown. Standard output carries protocol frames. */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import process from 'node:process';
import { Readable, Writable } from 'node:stream';
import * as context from '@okikio/context';
import * as pool from '@okikio/pool';
import * as worker from '@okikio/runtime/node/worker';
import * as channel from '@okikio/worker/process/channel';
import { host, maximum, planner } from './protocol.ts';
import type { Response } from './protocol.ts';

await using owner = context.create({ id: 'packing-host' });
await using threads = await pool.create({
	ctx: owner,
	maximum,
	maximumWaiting: 0,
	create: () => worker.open(owner, { module: new URL('./thread.ts', import.meta.url), protocol: planner }),
	async close(thread) {
		await thread[Symbol.asyncDispose]();
	},
});

let limit = 1;
let mode: 'ready' | 'resizing' | 'draining' = 'ready';
let active = 0;
let idle: PromiseWithResolvers<void> | undefined;
let draining: Promise<void> | undefined;
const holds = new Map<string, PromiseWithResolvers<void>>();

function drain(): Promise<void> {
	mode = 'draining';
	// A plan accepted just before drain may still be acquiring its thread.
	return draining ??= (async () => {
		await idle?.promise;
		await threads.drain();
	})();
}

await using server = channel.serve({
	protocol: host,
	input: Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>,
	output: Writable.toWeb(process.stdout) as unknown as WritableStream<Uint8Array>,
	finalize: drain,
	async run(request, ctx): Promise<Response> {
		switch (request.type) {
			case 'status':
				return { type: 'status', mode, limit, active, threads: threads.values().length, held: holds.size };
			case 'release':
				holds.get(request.hold)?.resolve();
				return { type: 'released' };
			case 'drain':
				await drain();
				return { type: 'drained' };
			case 'resize': {
				if (mode !== 'ready') return { type: 'busy' };
				if (request.limit < limit) {
					mode = 'resizing';
					// Stop admission before waiting so an arriving plan cannot borrow a thread we are closing.
					try {
						await idle?.promise;
						if (draining) return { type: 'busy' };
						const closed = await Promise.allSettled(
							threads.values().slice(request.limit).map((thread) => threads.retire(thread)),
						);
						const errors = closed.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
						if (errors.length) throw new AggregateError(errors, 'Could not close all excess threads.');
					} finally {
						if (!draining) mode = 'ready';
					}
				}
				if (draining) return { type: 'busy' };
				limit = request.limit;
				return { type: 'resized', limit };
			}
			case 'plan': {
				if (mode !== 'ready' || active >= limit) return { type: 'busy' };
				if (active++ === 0) idle = Promise.withResolvers<void>();
				try {
					await using lease = await threads.acquire(ctx);
					if (request.hold !== undefined) {
						if (holds.has(request.hold)) throw new Error('Duplicate hold ID.');
						// Tests hold an acquired lease so they can interrupt it without relying on thread startup time.
						const gate = Promise.withResolvers<void>();
						holds.set(request.hold, gate);
						try {
							await context.observe(ctx.signal, gate.promise);
						} finally {
							holds.delete(request.hold);
						}
					}
					try {
						return { type: 'planned', plan: await lease.value.request(ctx, request.input) };
					} catch (error) {
						if (!ctx.signal.aborted) lease.invalidate(error);
						throw error;
					}
				} finally {
					if (--active === 0) idle?.resolve();
				}
			}
		}
	},
});
await server.closed;
