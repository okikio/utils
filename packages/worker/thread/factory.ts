import type { Context } from '@okikio/context';
import * as failure from '@okikio/result/failure';
import type { Encoded as EncodedFailure } from '@okikio/result/failure';
import type { RawWorker, WorkerFactoryOptions } from './types.ts';
import { WorkerProtocolError } from './errors.ts';

/** Parent-side state for one correlated request that has not reached a terminal response. */
interface Pending<Response> {
	/** Request bytes remain charged through cancellation until the actual cleanup receipt. */
	readonly releaseBytes: () => void;
	/** Request context whose cancellation is forwarded to the matching Worker request. */
	readonly ctx: Context;
	readonly resolve: (value: Response) => void;
	readonly reject: (reason: unknown) => void;
	readonly unlink: () => void;
	/** True only after the request has entered the remote transport. */
	sent: boolean;
	/** Cancellation reserves the request until its release receipt or host retirement. */
	cancelling: boolean;
	/** Bounded cancellation fallback, cleared on every terminal transition. */
	timer?: ReturnType<typeof setTimeout>;
}

/** Discover the standard constructor only when opening a Worker without an explicit host factory. */
function createWorker(module: URL, options: WorkerFactoryOptions): RawWorker {
	const Constructor = (globalThis as typeof globalThis & {
		readonly Worker?: new (module: URL, options: WorkerFactoryOptions) => RawWorker;
	}).Worker;
	if (typeof Constructor !== 'function') {
		throw new TypeError('This runtime requires an explicit Worker factory or its Runtime Worker adapter.');
	}
	return new Constructor(module, options);
}

/** Reject malformed expected failures before they enter the parent request's terminal state. */
function assertEncodedFailure(value: unknown): EncodedFailure {
	if (!failure.isEncoded(value)) throw new WorkerProtocolError('Worker failure envelope is invalid.', value);
	return Object.freeze({ id: value.id, data: value.data, message: value.message });
}
export { assertEncodedFailure, createWorker, type Pending };
