import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { describe, it } from 'node:test';
import { onComplete, type ResponseCompletion } from '@okikio/http/response/completion';

describe('response completion cancellation ownership', () => {
	for (const cleanupOutcome of ['completed', 'failed'] as const) {
		it(`retains cancellation during a pending read when source cleanup ${cleanupOutcome}`, async () => {
			const entered = Promise.withResolvers<void>();
			const cleanup = Promise.withResolvers<void>();
			const reason = new Error('The caller stopped reading.');
			const failure = new Error('Source cleanup failed.');
			const observed: ResponseCompletion[] = [];
			let cancellations = 0;
			let sourceReason: unknown;
			const source = new ReadableStream<Uint8Array>({
				pull() {
					entered.resolve();
				},
				cancel(value) {
					cancellations++;
					sourceReason = value;
					return cleanup.promise;
				},
			}, { highWaterMark: 0 });
			const wrapped = onComplete(new Response(source), (value) => {
				observed.push(value);
			});
			const reader = wrapped.body!.getReader();
			const pendingRead = reader.read();
			await entered.promise;
			let settled = false;
			// Observe rejection at admission while retaining the exact cleanup outcome.
			const cancellation = reader.cancel(reason).then(
				() => {
					settled = true;
					return { status: 'completed' } as const;
				},
				(error: unknown) => {
					settled = true;
					return { status: 'failed', error } as const;
				},
			);
			try {
				deepStrictEqual(await pendingRead, { done: true, value: undefined });
				strictEqual(cancellations, 1);
				strictEqual(sourceReason, reason);
				strictEqual(source.locked, false);
				strictEqual(settled, false);
				strictEqual(observed.length, 0);
				if (cleanupOutcome === 'failed') cleanup.reject(failure);
				else cleanup.resolve();
				deepStrictEqual(
					await cancellation,
					cleanupOutcome === 'failed' ? { status: 'failed', error: failure } : { status: 'completed' },
				);
				deepStrictEqual(observed, [{ outcome: 'cancelled', bytes: 0, reason }]);
				strictEqual(observed[0]!.reason, reason);
				strictEqual(source.locked, false);
			} finally {
				cleanup.resolve();
				await cancellation;
				reader.releaseLock();
			}
		});
	}

	for (const pendingOutcome of ['chunk', 'eof', 'failure'] as const) {
		it(`keeps cancellation authoritative when a pending ${pendingOutcome} has not reached the wrapper`, async () => {
			const entered = Promise.withResolvers<void>();
			const reason = new Error('The caller stopped reading.');
			const failure = new Error('The source failed.');
			const observed: ResponseCompletion[] = [];
			let controller!: ReadableStreamDefaultController<Uint8Array>;
			const source = new ReadableStream<Uint8Array>({
				start(value) {
					controller = value;
				},
				pull() {
					entered.resolve();
				},
			}, { highWaterMark: 0 });
			const wrapped = onComplete(new Response(source), (value) => {
				observed.push(value);
			});
			const reader = wrapped.body!.getReader();
			const pendingRead = reader.read();
			await entered.promise;
			// Resolve the inner read, then cancel before its Promise continuation can
			// enqueue, close or error the consumer's already cancelled stream.
			if (pendingOutcome === 'chunk') controller.enqueue(new Uint8Array([1, 2, 3]));
			else if (pendingOutcome === 'eof') controller.close();
			else controller.error(failure);
			const cancellation = reader.cancel(reason).then(
				() => undefined,
				(error: unknown) => error,
			);
			try {
				deepStrictEqual(await pendingRead, { done: true, value: undefined });
				strictEqual(await cancellation, pendingOutcome === 'failure' ? failure : undefined);
				// A chunk that lost the race never reached this wrapper's delivery queue.
				deepStrictEqual(observed, [{ outcome: 'cancelled', bytes: 0, reason }]);
				strictEqual(observed[0]!.reason, reason);
				strictEqual(source.locked, false);
			} finally {
				await cancellation;
				reader.releaseLock();
			}
		});
	}
});
