/**
 * Schemas for single stored values that inspection reads from PostgreSQL rows: text, integers, choices, UUIDs, timestamps and lists.
 *
 * @module
 */
import type { Temporal } from '@okikio/duration/temporal';
import * as record from '@okikio/collection/record';
import * as schema from '@okikio/schema';
import { temporal } from '@okikio/duration/temporal';
import { ReferenceSchema } from '@okikio/workflow/execution';
/**

 * Fixed inspection records reject unknown fields so new payloads cannot accidentally enter operator

 * responses.

 */
export function object(input: unknown, keys: readonly string[]): Readonly<Record<string, unknown>> {
	if (!record.is(input)) schema.reject('Inspection data must be an inert record.');
	if (Object.keys(input).some((key) => !keys.includes(key))) schema.reject('Unknown inspection field.');
	return input;
}
/**
 * Read a stored result record. Fields this release does not know are dropped, not rejected, so a newer writer that
 * adds a field does not break an older inspector during a rolling deploy. Use `object()` for caller input.
 */
export function stored(input: unknown, keys: readonly string[]): Readonly<Record<string, unknown>> {
	if (!record.is(input)) schema.reject('Inspection data must be an inert record.');
	// Keep only the declared fields, so the result has the same shape on every release.
	const output: Record<string, unknown> = {};
	for (const key of keys) if (Object.hasOwn(input, key)) output[key] = input[key];
	return output;
}
/** Wire text is never coerced from credentials, objects, or other arbitrary values. */
export function text(input: unknown, maximum = Infinity, minimum = 1): string {
	if (typeof input !== 'string' || input.length < minimum || input.length > maximum) {
		schema.reject('Invalid inspection text.');
	}
	return input;
}
/**
 * Preserve identifiers already accepted by storage, including legacy lengths and exact cursor ordering
 * keys.
 */
export function storedText(input: unknown): string {
	return text(input, Infinity, 0);
}
/** Counts fail explicitly outside JavaScript's exact integer range. */
export function integer(input: unknown, maximum = Number.MAX_SAFE_INTEGER): number {
	if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0 || input > maximum) {
		schema.reject('Invalid inspection count.');
	}
	return input;
}
/** Only explicit booleans belong in the serialized contract. */
export function boolean(input: unknown): boolean {
	if (typeof input !== 'boolean') schema.reject('Invalid inspection boolean.');
	return input;
}
/** Nullable metadata stays explicit after JSON serialization. */
export function nullable<Value>(input: unknown, read: (value: unknown) => Value): Value | null {
	return input === null ? null : read(input);
}
/** Read one closed vocabulary without silently accepting a future incompatible state. */
export function choice<const Choices extends readonly string[]>(input: unknown, choices: Choices): Choices[number] {
	if (typeof input !== 'string' || !choices.includes(input)) schema.reject('Invalid inspection choice.');
	return input;
}
/** UUIDs use the same validation and normalization as execution references. */
export function uuid(input: unknown): string {
	return ReferenceSchema.parse({
		id: input,
		namespace: 'inspection',
		scope: 'inspection',
		definition: { kind: 'workflow', id: 'inspection', version: '1' },
	}).id.toLowerCase();
}
/**
 * Validate a saved UTC timestamp without rewriting its database precision.
 * Inspection accepts exactly milliseconds or microseconds because queue cursor
 * ordering depends on that text. The lexical guard owns this wire format;
 * Temporal rejects impossible calendar dates without normalizing them forward.
 */
export function timestamp(input: unknown): string {
	const result = text(input, 32);
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[0-5]\d\.\d{3}(?:\d{3})?Z$/.test(result)) {
		schema.reject('Invalid inspection timestamp.');
	}
	try {
		temporal.Instant.from(result);
	} catch {
		schema.reject('Invalid inspection timestamp.');
	}
	return result;
}
/** Show a saved time at millisecond precision, as the public schemas publish it. */
export function date(input: Temporal.Instant | null): string | null {
	if (input === null) return null;
	return timestamp(input.toString({ fractionalSecondDigits: 3, roundingMode: 'trunc' }));
}
/** A queue cursor keeps PostgreSQL's microseconds, so equal milliseconds still order exactly. */
export function exact(input: Temporal.Instant): string {
	return timestamp(input.toString({ fractionalSecondDigits: 6, roundingMode: 'trunc' }));
}
/** PostgreSQL bigint sequences remain decimal strings; Number would lose cursor precision. */
export function sequence(input: unknown): string {
	const value = text(input, 19);
	if (!/^[1-9]\d*$/.test(value) || BigInt(value) > 9_223_372_036_854_775_807n) {
		schema.reject('Invalid history sequence.');
	}
	return value;
}
/** Convert PostgreSQL aggregate strings and check exactness before returning public metadata. */
export function count(input: unknown): number {
	if (typeof input !== 'string' && typeof input !== 'number') schema.reject('Invalid database count.');
	if (typeof input === 'string' && !/^\d+$/.test(input)) schema.reject('Invalid database count.');
	return integer(Number(input));
}
/** Every public list has the same hard row bound, independently of database size. */
export function items<Value>(input: unknown, read: (value: unknown) => Value): Value[] {
	if (!Array.isArray(input) || input.length > 100) schema.reject('Invalid inspection page.');
	return input.map(read);
}
/** Result kinds disclose completion status without returning saved values or exception messages. */
export function outcome(input: unknown): 'success' | 'failure' | 'fault' | 'cancelled' | null {
	return nullable(input, (value) => choice(value, ['success', 'failure', 'fault', 'cancelled']));
}
