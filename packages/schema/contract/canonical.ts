/**
 * Canonical JSON: one exact text for one JSON value, so equal values have equal text and equal digests.
 *
 * Object keys are sorted by UTF-16 code units, as RFC 8785 requires. There is no white space. Numbers use the
 * ECMAScript number-to-string form, which RFC 8785 also uses. `-0` is written as `0`.
 *
 * @module
 */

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
	if (value === null || typeof value === 'boolean') return String(value);
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) throw new TypeError('Canonical JSON has no non-finite numbers.');
		return Object.is(value, -0) ? '0' : JSON.stringify(value);
	}
	if (typeof value === 'string') return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
	if (typeof value === 'object') {
		const keys = Object.keys(value).sort();
		const parts: string[] = [];
		for (const key of keys) {
			const entry = (value as Record<string, unknown>)[key];
			if (entry === undefined) continue;
			parts.push(`${JSON.stringify(key)}:${canonical(entry)}`);
		}
		return `{${parts.join(',')}}`;
	}
	throw new TypeError(`Canonical JSON cannot hold a ${typeof value}.`);
}
