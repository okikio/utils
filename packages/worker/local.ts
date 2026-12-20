/** Run typed work in the calling runtime with one active request and cooperative shutdown. @module */
import * as context from '@okikio/context';
import type { Context, Owned } from '@okikio/context';
import type { Child, Exit } from './supervisor/tree.ts';

/** Work could not enter this worker because it is busy or closed. */
export class UnavailableError extends Error {
	/** Create the admission failure before any handler code runs. */
	constructor() {
		super('The local worker is busy or closed.');
		this.name = 'UnavailableError';
	}
}

/** Own a logical worker in this event loop. */
export interface Worker<Request, Reply> extends Child, AsyncDisposable {
	/** Run one typed request, refusing a second request while the first owns the slot. */
	request(ctx: Context, request: Request): Promise<Reply>;
}

/**
 * Create a worker for small, cooperative work. Each request gets its own
 * cancellation and cleanup scope. A handler failure closes the worker, allowing
 * its supervisor to start a fresh generation. Request cancellation alone leaves
 * the worker usable after the handler and cleanup return.
 *
 * @example Give an import worker a typed, process-local request
 * ```ts
 * await using worker = local.start(ctx, (_request, input: string) => input.trim());
 * console.log(await worker.request(ctx, ' Ada ')); // Ada
 * ```
 */
export function start<Request, Reply>(
	ctx: Context,
	receive: (ctx: Owned, request: Request) => Reply | PromiseLike<Reply>,
): Worker<Request, Reply> {
	context.check(ctx);
	const controller = new AbortController();
	const terminal = Promise.withResolvers<Exit>();
	let active: Promise<Reply> | undefined;
	let stopping: Promise<void> | undefined;
	let failure: { readonly reason: unknown } | undefined;
	let cleanupFailed: { readonly reason: unknown } | undefined;

	function stop(reason?: unknown): Promise<void> {
		if (stopping) return stopping;
		// Publish the join before abort observers can reenter stop().
		const joined = Promise.withResolvers<void>();
		stopping = joined.promise;
		controller.abort(reason);
		const request = active;
		void (async () => {
			try {
				await request;
			} catch { /* request owns its reply or failure. */ }
			ctx.signal.removeEventListener('abort', abort);
			if (cleanupFailed) {
				terminal.resolve({ status: 'failed', reason: cleanupFailed.reason });
				joined.reject(cleanupFailed.reason);
			} else {
				terminal.resolve({ status: 'stopped', reason });
				joined.resolve();
			}
		})();
		return stopping;
	}

	const abort = () => void stop(ctx.signal.reason).catch(() => {});
	ctx.signal.addEventListener('abort', abort, { once: true });

	return Object.freeze({
		closed: terminal.promise,
		async request(requestCtx: Context, value: Request): Promise<Reply> {
			context.check(requestCtx);
			if (active || stopping) throw new UnavailableError();
			const scope = context.child(requestCtx, { signal: controller.signal });
			const result = Promise.resolve().then(async () => {
				let reply!: Reply;
				let rejected: { readonly reason: unknown } | undefined;
				try {
					context.check(scope);
					reply = await receive(scope, value);
					context.check(scope);
				} catch (reason) {
					rejected = { reason };
					if (!scope.signal.aborted) failure = rejected;
				}
				try {
					await scope[Symbol.asyncDispose]();
				} catch (cause) {
					const reason = rejected
						? new AggregateError([rejected.reason, cause], 'The request and its cleanup failed.')
						: cause;
					cleanupFailed = { reason };
					throw reason;
				}
				if (rejected) throw rejected.reason;
				return reply;
			});
			active = result;
			try {
				return await result;
			} finally {
				active = undefined;
				const stopped = cleanupFailed ?? failure;
				if (stopped) void stop(stopped.reason).catch(() => {});
			}
		},
		stop,
		[Symbol.asyncDispose]: () => stop('Local worker disposed.'),
	});
}

export type { Context, Owned } from '@okikio/context';
export type { Child, Exit } from './supervisor/tree.ts';
