/** Options, limits and checks that every persistent queue shares. Importing this module selects no database. @module */
import type { Contract } from '@okikio/schema/codec';
import * as json from '@okikio/collection/record/json';
import * as record from '@okikio/collection/record';
import type { Encoded as EncodedFailure } from '@okikio/result/failure';
import type { QueueRetentionOptions } from '@okikio/scheduler/queue';

/** One persistent queue's authored payloads and shared admission policy, without its database. */
export interface QueueOptions<Input extends Contract, Output extends Contract> {
	/** Receive local subscriber callback failures without failing committed work. */
	readonly onObserverError?: (error: unknown) => void | PromiseLike<void>;
	/** Isolated queue identity. Use separate namespaces for independently governed queues. */
	readonly namespace: string;
	/** Explicit payload contract revision. Every host using this namespace must agree. */
	readonly contract: string;
	/** Application values are encoded on add and decoded when claimed. */
	readonly input: Input;
	/** Application outputs are encoded on complete and decoded by result. */
	readonly output: Output;
	/** Shared active-item maximum. Defaults to 10,000. */
	readonly capacity?: number;
	/** Bounded terminal history and deduplication window. Defaults to 10,000 rows and 24 hours. */
	readonly retention?: QueueRetentionOptions;
	/** Poll interval in whole milliseconds, from 1 through 60,000. Defaults to 100. */
	readonly pollMilliseconds?: number;
	/** Encoded UTF-8 budget for each input, output, or failure, from 1 through 16 MiB. Defaults to 1 MiB. */
	readonly maximumBytes?: number;
	/** Maximum local waiting operations. Defaults to 1,000; excess waits reject before polling. */
	readonly maximumWaiters?: number;
}

/** Inspect the saved failure envelope without interpreting its domain-specific data. */
export function readFailure(value: unknown): EncodedFailure {
	const copied = json.copy(value);
	if (
		!record.is(copied) || typeof copied.id !== 'string' ||
		typeof copied.message !== 'string' || !Object.hasOwn(copied, 'data')
	) throw new TypeError('Invalid saved queue failure.');
	return Object.freeze({ id: copied.id, message: copied.message, data: copied.data });
}

/** Text identities are bounded before they enter database indexes or protocol observations. */
export function text(value: string, label: string, maximum: number): void {
	if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
		throw new TypeError(label + ' must contain 1..' + maximum + ' characters.');
	}
}

/** SQL integer fields use JavaScript's safe range. */
export function integer(value: number, label: string): number {
	if (!Number.isSafeInteger(value)) throw new RangeError(label + ' must be a safe integer.');
	return value;
}

/** Counts have both a lower and a caller-selected upper budget. */
export function count(value: number, label: string, maximum = Number.MAX_SAFE_INTEGER): number {
	if (integer(value, label) < 1 || value > maximum) {
		throw new RangeError(label + ' is outside its supported count range.');
	}
	return value;
}

/** Copy inert JSON and reject an oversized payload before any state is accepted. */
export function payload(value: unknown, maximumBytes: number): { readonly value: unknown; readonly text: string } {
	const copied = json.copy(value, { maximumDepth: 64, maximumNodes: 100_000 });
	const encoded = JSON.stringify(copied);
	if (new TextEncoder().encode(encoded).byteLength > maximumBytes) {
		throw new RangeError('Queue payload exceeds maximumBytes.');
	}
	return { value: copied, text: encoded };
}

/** Hosts disagree about the contract or limits already registered for a queue. */
export class PolicyConflictError extends Error {
	/** The namespace of this policy conflict error. */
	readonly namespace: string;
	/** Create a policy conflict error. */
	constructor(namespace: string) {
		super('Queue ' + JSON.stringify(namespace) + ' already has a different contract or retention/admission policy.');
		this.name = 'PolicyConflictError';
		this.namespace = namespace;
	}
}
