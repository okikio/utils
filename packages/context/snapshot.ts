import * as record from '@okikio/collection/record';
import type { Context, Owned, RestoreOptions, Snapshot } from './types.ts';
import { temporal } from '@okikio/duration/temporal';
import { create } from './mod.ts';

/** Create a serializable context snapshot. Cancellation is intentionally not serialized. */
export function snapshot(value: Context): Snapshot {
	return Object.freeze({
		id: value.id,
		...(value.traceId !== undefined ? { traceId: value.traceId } : {}),
		...(value.deploymentId !== undefined ? { deploymentId: value.deploymentId } : {}),
		...(value.idempotencyKey !== undefined ? { idempotencyKey: value.idempotencyKey } : {}),
		startedAt: value.startedAt.toString(),
		...(value.deadline !== undefined ? { deadline: value.deadline.toString() } : {}),
	});
}

/** Check inert transport fields before restoring a local lifetime. Date syntax is checked by restore(). */
export function isSnapshot(value: unknown): value is Snapshot {
	return record.is(value) && typeof value.id === 'string' && typeof value.startedAt === 'string' &&
		(value.traceId === undefined || typeof value.traceId === 'string') &&
		(value.deploymentId === undefined || typeof value.deploymentId === 'string') &&
		(value.idempotencyKey === undefined || typeof value.idempotencyKey === 'string') &&
		(value.deadline === undefined || typeof value.deadline === 'string');
}

/**
 * Let a caller stop waiting for a promise someone else owns. For example, a
 * request can stop waiting for a shared cache refresh when the client leaves.
 * The returned promise rejects with the exact abort reason. The refresh can
 * continue. Its owner chooses how to stop it and how to wait for its cleanup.
 * If the original promise rejects later, the observer handles that rejection.
 */
export function observe<Value>(signal: AbortSignal, value: Promise<Value>): Promise<Value> {
	return new Promise<Value>((resolve, reject) => {
		const finish = (action: () => void) => {
			signal.removeEventListener('abort', abort);
			action();
		};
		const abort = () => finish(() => reject(signal.reason));
		signal.addEventListener('abort', abort, { once: true });
		value.then((result) => finish(() => resolve(result)), (error) => finish(() => reject(error)));
		if (signal.aborted) abort();
	});
}

/** Restore a snapshot into a new local context and cancellation controller. */
export function restore(value: Snapshot, options: RestoreOptions = {}): Owned {
	return create({
		id: value.id,
		...(value.traceId !== undefined ? { traceId: value.traceId } : {}),
		...(value.deploymentId !== undefined ? { deploymentId: value.deploymentId } : {}),
		...(value.idempotencyKey !== undefined ? { idempotencyKey: value.idempotencyKey } : {}),
		startedAt: temporal.Instant.from(value.startedAt),
		...(value.deadline !== undefined ? { deadline: temporal.Instant.from(value.deadline) } : {}),
		...(options.signal !== undefined ? { signal: options.signal } : {}),
		...(options.clock !== undefined ? { clock: options.clock } : {}),
		...(options.instrument !== undefined ? { instrument: options.instrument } : {}),
	});
}
