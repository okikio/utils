import type { TreeModeType } from './types.ts';

/** Requested process-tree ownership mode is not implemented by the selected adapter. */
export class UnsupportedTreeModeError extends Error {
	/** Requested process ownership mode that the selected adapter does not support. */
	readonly tree: TreeModeType;

	/** Identify the requested ownership guarantee that this adapter cannot supply. */
	constructor(tree: TreeModeType) {
		super(`Process tree mode ${JSON.stringify(tree)} is not implemented by the selected runtime adapter.`);
		this.name = 'UnsupportedTreeModeError';
		this.tree = tree;
	}
}

/** Captured child output exceeded its configured byte limit. */
export class OutputLimitError extends Error {
	/** Async observation or data stream owned under this contract. */
	readonly stream: 'stdout' | 'stderr';
	/** Maximum byte budget admitted or retained by this operation. */
	readonly maximumBytes: number;

	/** Retain the output stream and byte limit that caused capture to stop. */
	constructor(stream: 'stdout' | 'stderr', maximumBytes: number) {
		super(`Child ${stream} exceeded its ${maximumBytes}-byte capture limit.`);
		this.name = 'OutputLimitError';
		this.stream = stream;
		this.maximumBytes = maximumBytes;
	}
}

/** Child process did not stop within the graceful and forced shutdown periods. */
export class ProcessStopTimeoutError extends Error {
	/** Native process identifier; it is not a durable activity identity. */
	readonly pid: number;

	/** Identify the child whose termination could not be confirmed within policy. */
	constructor(pid: number) {
		super(`Child process ${pid} did not stop within its shutdown policy.`);
		this.name = 'ProcessStopTimeoutError';
		this.pid = pid;
	}
}
