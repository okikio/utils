/**
 * Small values that the Worker host and the Worker server share: replies with a transfer list, fault diagnostics,
 * record and identifier checks.
 *
 * @module
 */
import type { WorkerReply, WorkerTransferable } from './types.ts';
import * as faultCore from '@okikio/result/fault';
/** Serialize a fault into bounded cloneable diagnostics without creating an application failure contract. */
export function serializeFault(value: unknown): Readonly<Record<string, unknown>> {
	const diagnostic = faultCore.encode(value);
	if (value instanceof Error && faultCore.isRecord(diagnostic)) return diagnostic;
	return Object.freeze({
		name: 'Error',
		message: typeof diagnostic === 'string' ? diagnostic : 'Worker faulted.',
		value: diagnostic,
	});
}
/** Reject empty or excessively large correlation identifiers before protocol state stores them. */
export function assertId(value: string, label: string): void {
	if (value.trim().length === 0) throw new TypeError(`${label} ID must not be empty.`);
	if (value.length > 512) throw new TypeError(`${label} ID must not exceed 512 characters.`);
}
/** Narrow unknown values before protocol envelope property access. */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/** Wrap a Worker response with an explicit transfer list. */
export function reply<Response>(
	response: Response,
	transfer: readonly WorkerTransferable[] = [],
): WorkerReply<Response> {
	return Object.freeze({ kind: 'worker-reply', response, transfer: Object.freeze([...transfer]) });
}
