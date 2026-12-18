import type { Exit, PullSource, Step, WorkflowOperation } from './kernel.ts';
import { defer, fromCallback } from './operation.ts';

/**
 * Adapt a synchronous iterator without materializing its values.
 *
 * The returned source is owned by the current branch Scope. Each call to
 * `next()` is one local operation. Scope closure invokes `iterator.return()` at
 * most once when the source did not finish normally.
 */
export function fromIterator<Value, Return = unknown>(
	iterator: Iterator<Value, Return>,
): WorkflowOperation<PullSource<Value, Return>> {
	return sourceOperation(iterator, 'iterator');
}

/**
 * Adapt an asynchronous iterator without cross-feeding values between branches.
 *
 * Cancellation calls `return()` and waits for it before branch unwind.
 */
export function fromAsyncIterator<Value, Return = unknown>(
	iterator: AsyncIterator<Value, Return>,
): WorkflowOperation<PullSource<Value, Return>> {
	return sourceOperation(iterator, 'async iterator');
}

/**
 * Adapt a WHATWG ReadableStream into a pull source with exact reader ownership.
 *
 * A read error cancels the reader before surfacing the failure. Normal stream
 * completion releases the reader lock. Branch cancellation cancels the reader
 * and waits for `releaseLock()` before unwind.
 */
export function fromReadableStream<Value>(
	stream: ReadableStream<Value>,
): WorkflowOperation<PullSource<Value, undefined>> {
	return Object.freeze({
		/**
		 * Build the operation lazily; Branch owns advancement and any yielded Step.
		 *
		 * @internal
		 */
		*[Symbol.iterator](): Generator<Step<unknown>, PullSource<Value, undefined>, Exit<unknown>> {
			const source = yield* fromCallback<PullSource<Value, undefined>>(
				'acquire readable stream',
				(resolve, reject, signal) => {
					let reader: ReadableStreamDefaultReader<Value>;
					try {
						reader = stream.getReader();
					} catch (error) {
						reject(error);
						return;
					}
					const handle = readableSource(reader);
					if (signal.aborted) {
						void handle.close(signal.reason).then(() => reject(signal.reason), reject);
						return;
					}
					resolve(handle);
					return () => handle.close(signal.reason);
				},
			)[Symbol.iterator]();
			yield* defer(() => source.close())[Symbol.iterator]();
			return source;
		},
	});
}

/**
 * Register iterator closure on the current branch before returning its pull source.
 *
 * @internal
 */
function sourceOperation<Value, Return>(
	iterator: Iterator<Value, Return> | AsyncIterator<Value, Return>,
	name: string,
): WorkflowOperation<PullSource<Value, Return>> {
	return Object.freeze({
		/**
		 * Build the operation lazily; Branch owns advancement and any yielded Step.
		 *
		 * @internal
		 */
		*[Symbol.iterator](): Generator<Step<unknown>, PullSource<Value, Return>, Exit<unknown>> {
			const source = iteratorSource(iterator, name);
			yield* defer(() => source.close())[Symbol.iterator]();
			return source;
		},
	});
}

/**
 * Wraps an iterator as a pull source whose `return()` cleanup is owned and invoked exactly once.
 *
 * @internal
 */
function iteratorSource<Value, Return>(
	iterator: Iterator<Value, Return> | AsyncIterator<Value, Return>,
	name: string,
): PullSource<Value, Return> {
	let done = false;
	let closing: Promise<void> | undefined;
	const close = (_reason?: unknown): Promise<void> => {
		if (done) return Promise.resolve();
		if (closing !== undefined) return closing;
		closing = Promise.resolve(iterator.return?.()).then(
			() => {
				done = true;
			},
			(error) => {
				done = true;
				throw error;
			},
		);
		return closing;
	};
	const source = Object.freeze(
		{
			/**
			 * Request one value from this owned source. Discard closes the source before Branch resumes cleanup.
			 *
			 * @internal
			 */
			next(): WorkflowOperation<IteratorResult<Value, Return>> {
				return fromCallback(`${name} next`, (resolve, reject, signal) => {
					if (done) {
						resolve(Object.freeze({ done: true, value: undefined as Return }));
						return;
					}
					void Promise.resolve(iterator.next()).then((result) => {
						if (result.done) done = true;
						resolve(result);
					}, reject);
					return () => close(signal.reason);
				});
			},
			close,
			/**
			 * Releases owned state and waits for cleanup completion when used with `await using`.
			 *
			 * @internal
			 */
			async [Symbol.asyncDispose](): Promise<void> {
				await close();
			},
		} satisfies PullSource<Value, Return>,
	);
	return source;
}

/**
 * Own one stream reader through completion or cancellation, releasing its lock exactly once.
 *
 * @internal
 */
function readableSource<Value>(reader: ReadableStreamDefaultReader<Value>): PullSource<Value, undefined> {
	let released = false;
	let done = false;
	let closing: Promise<void> | undefined;
	const release = (): void => {
		if (released) return;
		released = true;
		reader.releaseLock();
	};
	const close = (reason?: unknown): Promise<void> => {
		if (released) return Promise.resolve();
		if (closing !== undefined) return closing;
		closing = (done ? Promise.resolve() : Promise.resolve(reader.cancel(reason)))
			.then(
				() => {
					done = true;
					release();
				},
				(error) => {
					done = true;
					release();
					throw error;
				},
			);
		return closing;
	};
	return Object.freeze({
		/**
		 * Request one value from this owned source. Discard closes the source before Branch resumes cleanup.
		 *
		 * @internal
		 */
		next(): WorkflowOperation<IteratorResult<Value, undefined>> {
			return fromCallback('read stream chunk', (resolve, reject, signal) => {
				if (done || released) {
					resolve(Object.freeze({ done: true, value: undefined }));
					return;
				}
				void reader.read().then((result) => {
					if (result.done) {
						done = true;
						release();
						resolve(Object.freeze({ done: true, value: undefined }));
						return;
					}
					resolve(Object.freeze({ done: false, value: result.value }));
				}, (error) => {
					void close(error).then(
						() => reject(error),
						(cleanupError) =>
							reject(new AggregateError([error, cleanupError], 'ReadableStream read and cleanup both failed.')),
					);
				});
				return () => close(signal.reason);
			});
		},
		close,
		/**
		 * Releases owned state and waits for cleanup completion when used with `await using`.
		 *
		 * @internal
		 */
		async [Symbol.asyncDispose](): Promise<void> {
			await close();
		},
	});
}
