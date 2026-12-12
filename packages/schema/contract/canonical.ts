/**
 * Canonical JSON: one exact text for one JSON value, so equal values have equal text and equal digests.
 *
 * Object keys are sorted by UTF-16 code units, as RFC 8785 requires. There is no white space. Numbers use the
 * ECMAScript number-to-string form, which RFC 8785 also uses. `-0` is written as `0`.
 *
 * @module
 */
import { stringify } from '@okikio/collection/record/json';

/**
 * Write a JSON value as canonical text.
 *
 * @example
 * ```ts
 * import { canonical } from '@okikio/schema/contract';
 * canonical({ b: 1, a: [true, null] }); // '{"a":[true,null],"b":1}'
 * ```
 *
 * @throws {TypeError} When the value is not JSON: `undefined`, a function, a symbol, a bigint or a non-finite number.
 */
export function canonical(value: unknown): string {
	// The shared JSON reader checks own data properties before sorting keys. Keep its depth and node limits.
	return stringify(value, { maximumBytes: Number.MAX_SAFE_INTEGER });
}
