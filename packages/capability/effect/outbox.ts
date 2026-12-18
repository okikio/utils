import { asyncDispose } from '@okikio/dispose';
import type { Temporal } from '@okikio/duration/temporal';
import * as contextCore from '@okikio/context';
import type { Context } from '@okikio/context';
import type { Queue, QueueClaim } from '@okikio/scheduler/queue';
import type {
	EffectDefinition,
	EffectDrainOptions,
	EffectEncoded,
	EffectHandler,
	EffectOccurrence,
	EffectOutbox,
	EffectOutboxOptions,
	EffectReceiptType,
} from './types.ts';
import { MissingEffectHandlerError } from './errors.ts';
import { assertKey, decode, defaultIdentity, encode, handlerTable, positiveInteger } from './core.ts';

/**
 * Create a queue-backed effect outbox.
 *
 * Producer acceptance occurs when `queue.add()` commits the idempotent outbox
 * item. `drain()` later claims that item and invokes the one exact handler. The
 * injected queue remains caller-owned unless `disposeQueue` is true.
 */
export function outbox(options: EffectOutboxOptions): EffectOutbox {
	const maximumAttempts = positiveInteger(options.maximumAttempts ?? 8, 'effect maximumAttempts');
	const handlers = handlerTable(options.handlers);
	const definitions = [...handlers.keys()];
	const retryDelay = options.retryDelay ?? { seconds: 1 };
	const identity = options.identity ?? defaultIdentity;
	let closed = false;
	let closePromise: Promise<void> | undefined;

	const box = Object.freeze(
		{
			async emit(ctx: Context, occurrence: EffectOccurrence) {
				contextCore.check(ctx);
				if (closed) throw new Error('Effect outbox is closed.');
				if (!handlers.has(occurrence.definition)) throw new MissingEffectHandlerError(occurrence.definition);
				const encoded = await encode(occurrence);
				const key = await identity(ctx, occurrence);
				assertKey(key);
				await options.queue.add(ctx, encoded, { key });
			},
			/**
			 * Claim at most the requested batch and deliver it one item at a time.
			 * Queue claims decide which attempt may acknowledge each item. A handler
			 * can already have performed its external write when acknowledgement fails,
			 * so the handler still needs a repeat-safe business identity.
			 */
			async drain(ctx: Context, drainOptions: EffectDrainOptions = {}) {
				contextCore.check(ctx);
				if (closed) throw new Error('Effect outbox is closed.');
				const limit = positiveInteger(drainOptions.limit ?? 1, 'effect drain limit');
				const claims = await options.queue.claim(ctx, {
					owner: drainOptions.owner ?? ctx.id,
					limit,
					...(drainOptions.duration === undefined ? {} : { duration: drainOptions.duration }),
				});
				let accepted = 0;
				let retried = 0;
				let failed = 0;
				// Finish each claimed delivery before starting the next; this loop does not create parallel sink calls.
				for (const claim of claims) {
					contextCore.check(ctx);
					const result = await dispatch(ctx, claim, options.queue, definitions, handlers, maximumAttempts, retryDelay);
					if (result === 'accepted') accepted++;
					else if (result === 'retried') retried++;
					else failed++;
				}
				return Object.freeze({ claimed: claims.length, accepted, retried, failed });
			},
			close(reason?: unknown) {
				closePromise ??= (async () => {
					if (closed) return;
					closed = true;
					if (options.disposeQueue === true) await options.queue.close(reason);
				})();
				return closePromise;
			},
			async [asyncDispose]() {
				await box.close('Effect outbox was disposed.');
			},
		} satisfies EffectOutbox,
	);
	return box;
}

/**
 * Accept one occurrence, then acknowledge its fenced queue claim. Failure of
 * acknowledgement can cause redelivery even after the handler accepted it, so
 * handlers need idempotent acceptance. Cancellation leaves the claim to expire;
 * other decode, handler, or completion failures consume the configured retry budget.
 */
async function dispatch(
	ctx: Context,
	claim: QueueClaim<EffectEncoded>,
	queue: Queue<EffectEncoded, EffectReceiptType>,
	definitions: readonly EffectDefinition[],
	handlers: ReadonlyMap<EffectDefinition, EffectHandler>,
	maximumAttempts: number,
	retryDelay: Temporal.Duration | Temporal.DurationLike | string,
): Promise<'accepted' | 'retried' | 'failed'> {
	try {
		const occurrence = await decode(claim.value, definitions);
		const handler = handlers.get(occurrence.definition);
		if (handler === undefined) throw new MissingEffectHandlerError(occurrence.definition);
		await handler.accept(ctx, occurrence);
		await queue.complete(ctx, claim, Object.freeze({ id: occurrence.definition.id, key: occurrence.key }));
		return 'accepted';
	} catch (error) {
		// Cancellation leaves the claim to expire. A cancelled drain must not use
		// an already-cancelled context to mutate durable retry state.
		if (ctx.signal.aborted) throw error;
		if (claim.attempt < maximumAttempts) {
			await queue.retry(ctx, claim, { delay: retryDelay });
			return 'retried';
		}
		await queue.fail(
			ctx,
			claim,
			Object.freeze({
				id: 'effect.handler-fault',
				data: Object.freeze({ effectId: claim.value.id, effectKey: claim.value.key, attempt: claim.attempt }),
				message: error instanceof Error ? error.message : 'Effect handler faulted.',
			}),
		);
		return 'failed';
	}
}
