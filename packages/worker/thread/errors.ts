import type { Encoded as EncodedFailure } from '@okikio/result/failure';

/** Worker returned an expected encoded failure. */
export class WorkerFailureError extends Error {
	/** Expected failure data retained under its declared contract. */
	readonly failure: EncodedFailure;

	/** Preserve the validated declared failure envelope for application inspection. */
	constructor(failure: EncodedFailure) {
		super(failure.message);
		this.name = 'WorkerFailureError';
		this.failure = failure;
	}
}

/** Worker returned or raised an unexpected fault. */
export class WorkerFaultError extends Error {
	/** Unexpected diagnostic data projected for this boundary. */
	readonly fault: unknown;

	/** Retain the unexpected fault as diagnostic data and as the error cause. */
	constructor(fault: unknown) {
		super(fault instanceof Error ? fault.message : 'Worker faulted.', { cause: fault });
		this.name = 'WorkerFaultError';
		this.fault = fault;
	}
}

/** Worker wire protocol was violated. */
export class WorkerProtocolError extends Error {
	/** Original invalid protocol frame retained for diagnostics. */
	readonly messageValue: unknown;

	/** Keep the invalid frame locally so correlation failures can be diagnosed. */
	constructor(message: string, messageValue?: unknown) {
		super(message);
		this.name = 'WorkerProtocolError';
		this.messageValue = messageValue;
	}
}

/** Worker stopped before a pending request completed. */
export class WorkerStoppedError extends Error {
	/** Caller or runtime reason retained for cancellation or failure diagnostics. */
	readonly reason: unknown;

	/** Carry the stop reason when this host cannot provide a request result. */
	constructor(reason?: unknown) {
		super('Worker stopped before the request completed.', reason === undefined ? undefined : { cause: reason });
		this.name = 'WorkerStoppedError';
		this.reason = reason;
	}
}
