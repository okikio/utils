import * as record from '@okikio/collection/record';
import type { Context, Owner, RestoreOptions, Snapshot } from './types.ts';
import { temporal } from '@okikio/duration/temporal';
import { create } from './core.ts';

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
	const result = Promise.withResolvers<Value>();
	// A borrowed promise may never settle. Give its callbacks a detachable
	// slot so stopping one request releases its signal and rejection reason.
	const slot: Observation<Value> = { result, stop };
	function stop(): void {
		slot.result = undefined;
		slot.stop = undefined;
		try {
			signal.removeEventListener('abort', abort);
		} catch (error) {
			result.reject(error);
		}
	}
	function abort(): void {
		result.reject(signal.reason);
		stop();
	}
	follow(value, slot);
	try {
		if (signal.aborted) abort();
		else {
			signal.addEventListener('abort', abort, { once: true });
			if (signal.aborted) abort();
		}
	} catch (error) {
		// A structural signal can throw after retaining the listener.
		result.reject(error);
		stop();
	}
	return result.promise;
}

interface Observation<Value> {
	result?: PromiseWithResolvers<Value>;
	stop?: () => void;
}

/** Keep these reactions outside observe's scope. They retain only the cleared slot after abort. */
function follow<Value>(value: Promise<Value>, slot: Observation<Value>): void {
	value.then((item) => {
		slot.result?.resolve(item);
		slot.stop?.();
	}, (error) => {
		slot.result?.reject(error);
		slot.stop?.();
	});
}

/** Restore a snapshot into a new local context and cancellation controller. */
export function restore(value: Snapshot, options: RestoreOptions = {}): Owner {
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
