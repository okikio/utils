import type { Encoded as EncodedFailure } from '@okikio/result/failure';

/** A framed process peer returned an expected encoded failure. */
export class ChannelFailureError extends Error {
	/** Encoded declared failure returned by the child request. */
	readonly failure: EncodedFailure;

	/** Create one parent-side error for a declared child failure envelope. */
	constructor(failure: EncodedFailure) {
		super(failure.message);
		this.name = 'ChannelFailureError';
		this.failure = failure;
	}
}

/** The child process reported an unexpected request fault. */
export class ChannelFaultError extends Error {
	/** Cloneable unexpected fault reported by the child process. */
	readonly fault: unknown;

	/** Create one parent-side error for an unexpected child fault. */
	constructor(fault: unknown) {
		super('Process channel request faulted.', { cause: fault });
		this.name = 'ChannelFaultError';
		this.fault = fault;
	}
}

/** Framing, correlation, or schema validation no longer makes the process channel trustworthy. */
export class ChannelProtocolError extends Error {
	/** Invalid frame or payload value that made request correlation untrustworthy. */
	readonly value: unknown;

	/** Create one protocol error and retain the invalid value for local diagnostics. */
	constructor(message: string, value?: unknown) {
		super(message);
		this.name = 'ChannelProtocolError';
		this.value = value;
	}
}

/** The channel closed before one pending request reached a terminal response. */
export class ChannelClosedError extends Error {
	/** Local or remote reason associated with channel shutdown. */
	readonly reason: unknown;

	/** Create one terminal error for a request attempted after channel shutdown. */
	constructor(reason?: unknown) {
		super('Process channel closed before the request completed.', reason === undefined ? undefined : { cause: reason });
		this.name = 'ChannelClosedError';
		this.reason = reason;
	}
}
