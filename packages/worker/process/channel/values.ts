/**
 * Small values that both sides of a process channel share: frame limits, fault diagnostics, encoded failures, identifier and record checks.
 *
 * @module
 */
import * as failure from '@okikio/result/failure';
import * as faultCore from '@okikio/result/fault';
import type { Encoded as EncodedFailure } from '@okikio/result/failure';
import { ChannelProtocolError } from './errors.ts';
/** Default hard limit for one newline-framed protocol message. */
const DEFAULT_MAXIMUM_FRAME_BYTES = 1_048_576;
/** Validate the configured frame bound before any stream ownership is acquired. */
export function limit(value: number | undefined): number {
	const resolved = value ?? DEFAULT_MAXIMUM_FRAME_BYTES;
	if (!Number.isSafeInteger(resolved) || resolved < 1) {
		throw new TypeError('maximumFrameBytes must be a positive safe integer.');
	}
	return resolved;
}
/** Convert unexpected local faults to bounded JSON-compatible diagnostic data. */
export function fault(value: unknown): Readonly<Record<string, unknown>> {
	const diagnostic = faultCore.encode(value);
	if (value instanceof Error && faultCore.isRecord(diagnostic)) return diagnostic;
	return Object.freeze({
		name: 'Error',
		message: typeof diagnostic === 'string' ? diagnostic : 'Process channel faulted.',
		value: diagnostic,
	});
}
/** Validate an expected failure frame when the protocol does not supply a stricter schema. */
export function encodedFailure(value: unknown): EncodedFailure {
	if (!failure.isEncoded(value)) throw new ChannelProtocolError('Process channel failure frame is invalid.', value);
	return Object.freeze({ id: value.id, data: value.data, message: value.message });
}
/** Reject empty or excessively large protocol identifiers before correlation state stores them. */
export function assertId(value: string, label: string): void {
	if (value.trim().length === 0) throw new TypeError(`${label} ID must not be empty.`);
	if (value.length > 512) throw new TypeError(`${label} ID must not exceed 512 characters.`);
}
/** Narrow unknown JSON before channel frame property access. */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}
/** Observe promise settlement without propagating it into the caller's cleanup path. */
export async function settles(value: Promise<unknown>): Promise<void> {
	try {
		await value;
	} catch { /* close already records the local reason */ }
}
