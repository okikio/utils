/** Readers for single values: strings, numbers, booleans, dates, literals, coercion and guards. @module */
import * as recordCore from '@okikio/collection/record';
import * as jsonValues from '@okikio/collection/record/json';
import { jsonSchema, reject } from './validation.ts';
import type { JsonReader } from './validation.ts';
import { type NumberOptions, type StringOptions } from './shapes.ts';
import { build, child, codePointLength, length } from './reader.ts';
import { marking, opaque } from './marks.ts';

/** Validate a primitive string with an owned, repeatable pattern check. */
export function string(options: StringOptions = {}): JsonReader<string, string> {
	recordCore.assert(options, 'string options');
	const { minLength, maxLength } = options;
	length(minLength, 'minLength');
	length(maxLength, 'maxLength');
	if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
		throw new RangeError('minLength exceeds maxLength.');
	}
	const pattern = options.pattern === undefined ? undefined : new RegExp(options.pattern.source, options.pattern.flags);
	return build(
		(value) => {
			if (typeof value !== 'string') reject('Expected a string.');
			const unbounded = minLength === undefined && maxLength === undefined;
			const size = unbounded ? 0 : codePointLength(value);
			if (minLength !== undefined && size < minLength) {
				reject(`Expected at least ${minLength} characters.`);
			}
			if (maxLength !== undefined && size > maxLength) {
				reject(`Expected at most ${maxLength} characters.`);
			}
			if (pattern !== undefined) {
				pattern.lastIndex = 0;
				if (!pattern.test(value)) reject(`String does not match ${pattern.source}.`);
			}
			return value;
		},
		true,
		() => {
			if (
				pattern !== undefined &&
				(!pattern.unicode || pattern.ignoreCase || pattern.multiline || pattern.dotAll || pattern.sticky)
			) {
				throw new TypeError(
					'JSON Schema patterns require Unicode u mode without i, m, s, v or y flags; validation still preserves the authored RegExp.',
				);
			}
			return {
				type: 'string',
				...(minLength === undefined ? {} : { minLength }),
				...(maxLength === undefined ? {} : { maxLength }),
				...(pattern === undefined ? {} : { pattern: pattern.source }),
			};
		},
	);
}

/** Validate one finite number and optional exact bounds. */
export function number(options: NumberOptions = {}): JsonReader<number, number> {
	recordCore.assert(options, 'number options');
	const { integer, minimum, maximum, exclusiveMinimum, exclusiveMaximum } = options;
	if (integer !== undefined && typeof integer !== 'boolean') throw new TypeError('integer must be a boolean.');
	for (const bound of [minimum, maximum, exclusiveMinimum, exclusiveMaximum]) {
		if (bound !== undefined && !Number.isFinite(bound)) throw new TypeError('Number bounds must be finite.');
	}
	if (minimum !== undefined && maximum !== undefined && minimum > maximum) {
		throw new RangeError('minimum exceeds maximum.');
	}
	return build(
		(value) => {
			if (typeof value !== 'number' || !Number.isFinite(value)) reject('Expected a finite number.');
			if (integer && !Number.isSafeInteger(value)) reject('Expected a safe integer.');
			if (
				minimum !== undefined && value < minimum || maximum !== undefined && value > maximum ||
				exclusiveMinimum !== undefined && value <= exclusiveMinimum ||
				exclusiveMaximum !== undefined && value >= exclusiveMaximum
			) {
				reject('Number is outside the permitted range.');
			}
			return value;
		},
		true,
		() => ({
			type: integer ? 'integer' : 'number',
			// Authored bounds can narrow the safe-integer range, but cannot widen it.
			...(integer
				? {
					minimum: Math.max(Number.MIN_SAFE_INTEGER, minimum ?? Number.MIN_SAFE_INTEGER),
					maximum: Math.min(Number.MAX_SAFE_INTEGER, maximum ?? Number.MAX_SAFE_INTEGER),
				}
				: {
					...(minimum === undefined ? {} : { minimum }),
					...(maximum === undefined ? {} : { maximum }),
				}),
			...(exclusiveMinimum === undefined ? {} : { exclusiveMinimum }),
			...(exclusiveMaximum === undefined ? {} : { exclusiveMaximum }),
		}),
	);
}

/** Accept only a boolean, without truthiness coercion. */
export function boolean(): JsonReader<boolean, boolean> {
	return build(
		(value) => {
			if (typeof value !== 'boolean') reject('Expected a boolean.');
			return value;
		},
		true,
		() => ({ type: 'boolean' }),
	);
}

/**
 * Accept every value and retain the caller's payload ownership. A plain projection is `{}`; a contract projection
 * marks it `x-opaque: "unknown"`, because the value can hold a function or a class that JSON cannot carry. Use
 * `json()` for a value that must stay JSON.
 */
export function unknown(): JsonReader<unknown> {
	return build((value) => value, true, (_io, options) => marking(options) ? opaque('unknown') : {}, {
		input: true,
		output: true,
	});
}

/** Accept a valid Date instance and borrow it; use schema/time for an ISO wire representation. */
export function date(): JsonReader<Date, Date> {
	return build((value) => {
		if (!(value instanceof Date) || !Number.isFinite(value.getTime())) reject('Expected a valid Date.');
		return value;
	}, true);
}

/** Accept one exact primitive value. Signed zero follows JSON numeric equality. */
export function literal<const Value extends string | number | boolean | null | undefined>(
	expected: Value,
): JsonReader<Value, Value> {
	if (typeof expected === 'number' && !Number.isFinite(expected)) {
		throw new TypeError('Numeric literals must be finite.');
	}
	return build(
		(value) => {
			if (value !== expected) reject(`Expected literal ${String(expected)}; received ${typeof value}.`);
			return expected;
		},
		true,
		expected === undefined ? undefined : () => ({ const: expected }),
		{ input: expected === undefined, output: expected === undefined },
	);
}

/** Accept one member of a nonempty, snapshotted primitive set. */
export function oneOf<
	const Values extends readonly [string | number | boolean | null, ...(string | number | boolean | null)[]],
>(values: Values): JsonReader<Values[number], Values[number]> {
	// Duplicate authored choices do not change membership; draft 07 requires a unique enum.
	const owned = [...new Set(values)];
	if (
		owned.length === 0 ||
		owned.some((value) =>
			value !== null && !['string', 'number', 'boolean'].includes(typeof value) ||
			typeof value === 'number' && !Number.isFinite(value)
		)
	) throw new TypeError('oneOf requires finite primitive choices.');
	return build(
		(value) => {
			if (!owned.includes(value as Values[number])) reject('Value is not one of the declared choices.');
			return value as Values[number];
		},
		true,
		() => ({ enum: [...owned] }),
	);
}

/** Explicit primitive conversion retains the accepted input type for every builder. */
export interface Coercion {
	/** Convert finite numbers and nonempty decimal strings before applying numeric constraints. */
	number(options?: NumberOptions): JsonReader<number, string | number>;
	/** Convert strings, finite numbers and booleans without invoking object conversion methods. */
	string(options?: StringOptions): JsonReader<string, string | number | boolean>;
	/** Accept true, false, "true" and "false", rather than arbitrary truthy values. */
	boolean(): JsonReader<boolean, boolean | 'true' | 'false'>;
}

/** Explicit coercion accepts only documented primitive sources; objects never execute custom conversion methods. */
export const coerce: Readonly<Coercion> = Object.freeze({
	/** Convert a finite number or nonempty decimal string, then apply ordinary numeric constraints. */
	number(options: NumberOptions = {}): JsonReader<number, string | number> {
		const target = number(options);
		return build(
			(value, policy) => {
				if (typeof value === 'string') {
					if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())) {
						reject('Expected a decimal numeric string.');
					}
					return child(target, Number(value), policy);
				}
				return child(target, value, policy);
			},
			false,
			(io, options) => {
				if (io === 'input') {
					throw new TypeError('Numeric coercion constraints cannot be represented faithfully as JSON Schema input.');
				}
				return jsonSchema(target, 'output', options);
			},
		);
	},
	/** Convert string, finite number, or boolean explicitly. Nullish values and objects reject. */
	string(options: StringOptions = {}): JsonReader<string, string | number | boolean> {
		const target = string(options);
		return build(
			(value, policy) => {
				if (
					typeof value !== 'string' && typeof value !== 'boolean' &&
					!(typeof value === 'number' && Number.isFinite(value))
				) reject('Expected a string, finite number, or boolean.');
				return child(target, String(value), policy);
			},
			false,
			(io, options) => {
				if (io === 'input') {
					throw new TypeError('String coercion constraints cannot be represented faithfully as JSON Schema input.');
				}
				return jsonSchema(target, 'output', options);
			},
		);
	},
	/** Convert true/false and the exact strings "true"/"false"; never use truthiness. */
	boolean(): JsonReader<boolean, boolean | 'true' | 'false'> {
		return build(
			(value) => {
				if (value === true || value === 'true') return true;
				if (value === false || value === 'false') return false;
				reject('Expected true or false.');
			},
			false,
			(io) => io === 'input' ? { enum: [true, false, 'true', 'false'] } : { type: 'boolean' },
		);
	},
});

/** Validate finite JSON data with explicit depth and node limits, returning containers with no borrowed references. */
export function json(options: jsonValues.Options = {}): JsonReader<jsonValues.Value, jsonValues.Value> {
	recordCore.assert(options, 'JSON options');
	const policy = { ...options };
	jsonValues.copy(null, policy);
	return build(
		(value) => {
			try {
				return jsonValues.copy(value, policy);
			} catch (error) {
				if (error instanceof TypeError || error instanceof RangeError) reject(error.message);
				throw error;
			}
		},
		true,
		(_io, options) =>
			marking(options)
				? {
					'x-rule': {
						name: 'json',
						depth: policy.maximumDepth ?? 128,
						nodes: policy.maximumNodes ?? 1_000_000,
						units: policy.maximumStringCodeUnits ?? 16_777_216,
					},
				}
				: {},
	);
}

/** Expose a precise type guard as an owned identity validator. The predicate validates but must not transform its input. */
export function guard<Value>(
	predicate: (value: unknown) => value is Value,
	message = 'Value does not satisfy the declared guard.',
): JsonReader<Value, Value> {
	return build(
		(value) => {
			if (!predicate(value)) reject(message);
			return value;
		},
		true,
		(_io, options) => {
			if (!marking(options)) throw new TypeError('This schema cannot be represented faithfully as JSON Schema.');
			return opaque('guard');
		},
	);
}
