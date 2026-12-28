/**
 * Named rules: checks that a JSON Schema keyword cannot state exactly, with one implementation per language.
 *
 * A closure is not portable, so a contract names each check instead. The TypeScript reader runs the check here; a Rust
 * reader runs `okikio_contract::rules` with the same name. Both run the shared cases in `fixtures/rules.json`, so the
 * two implementations cannot drift.
 *
 * | Rule | Accepts |
 * | --- | --- |
 * | `rfc3339-instant` | `YYYY-MM-DDTHH:MM:SS[.fraction](Z|±HH:MM)`, upper-case `T` and `Z`, a real calendar day, no leap second |
 * | `safe-integer` | An integer from -(2^53 - 1) to 2^53 - 1, optionally inside `minimum` and `maximum` |
 * | `integer-string` | Base-10 integer text of any size: an optional `-` and digits with no leading zero |
 * | `decimal-string` | Base-10 text: an optional `-`, digits with no leading zero, an optional fraction, optionally inside `digits` and `scale` |
 * | `length` | A string whose length in UTF-16 code units is inside `minimum` and `maximum` |
 * | `json` | A JSON value inside `depth`, `nodes` and `units` (UTF-16 code units of keys and strings) |
 *
 * JSON Schema `minLength` counts code points, not UTF-16 units, so `length` is a rule and not a keyword.
 *
 * @module
 */
import * as schema from '../mod.ts';
import { build } from '../reader.ts';
import { marking } from '../marks.ts';
import { reject } from '../validation.ts';
import type { JsonReader } from '../validation.ts';
import type { Options as JsonOptions, Value as JsonValue } from '@okikio/collection/record/json';

/** Names of the rules that every contract runtime implements. */
export type RuleNameType =
	| 'rfc3339-instant'
	| 'safe-integer'
	| 'integer-string'
	| 'decimal-string'
	| 'length'
	| 'json';

/** A rule as a contract records it: the name and its parameters. */
export interface RuleType {
	/** Rule name. */
	readonly name: RuleNameType;
	/** Inclusive lower bound, for `safe-integer` and `length`. */
	readonly minimum?: number;
	/** Inclusive upper bound, for `safe-integer` and `length`. */
	readonly maximum?: number;
	/** Largest count of digits before and after the point together, for `decimal-string`. */
	readonly digits?: number;
	/** Largest count of digits after the point, for `decimal-string`. */
	readonly scale?: number;
	/** Maximum nesting, for `json`. A primitive root has depth zero. */
	readonly depth?: number;
	/** Maximum primitive and container nodes, for `json`. */
	readonly nodes?: number;
	/** Maximum UTF-16 code units in keys and strings, for `json`. */
	readonly units?: number;
}

/** Every rule name, in a stable order. */
export const names: readonly RuleNameType[] = Object.freeze([
	'rfc3339-instant',
	'safe-integer',
	'integer-string',
	'decimal-string',
	'length',
	'json',
]);

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/u;
const DECIMAL = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u;
const INTEGER = /^-?(?:0|[1-9][0-9]*)$/u;

/** Return true when `value` is decimal text inside the digit limits of the rule. A sign and the point do not count. */
function isDecimal(value: unknown, rule: RuleType): boolean {
	if (typeof value !== 'string' || !DECIMAL.test(value)) return false;
	const unsigned = value.startsWith('-') ? value.slice(1) : value;
	const point = unsigned.indexOf('.');
	const fraction = point === -1 ? 0 : unsigned.length - point - 1;
	const total = unsigned.length - (point === -1 ? 0 : 1);
	return (rule.digits === undefined || total <= rule.digits) && (rule.scale === undefined || fraction <= rule.scale);
}

/** Days in a month of the proleptic Gregorian calendar. */
function days(year: number, month: number): number {
	if (month === 2) {
		const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
		return leapYear ? 29 : 28;
	}
	if ([4, 6, 9, 11].includes(month)) return 30;
	return 31;
}

/** Return true when `value` is an RFC 3339 instant with a real calendar day and no leap second. */
function isInstant(value: unknown): boolean {
	if (typeof value !== 'string') return false;
	const match = INSTANT.exec(value);
	if (match === null) return false;
	const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [
		number,
		number,
		number,
		number,
		number,
		number,
	];
	if (month < 1 || month > 12 || day < 1 || day > days(year, month)) return false;
	if (hour > 23 || minute > 59 || second > 59) return false;
	if (match[7] !== undefined && (Number(match[7]) > 23 || Number(match[8]) > 59)) return false;
	return true;
}

/** Count nodes, depth and UTF-16 units of a JSON value; return false past any limit or on a non-JSON value. */
function bounded(value: unknown, rule: RuleType): boolean {
	const depth = rule.depth ?? 128;
	const nodes = rule.nodes ?? 1_000_000;
	const units = rule.units ?? 16_777_216;
	let seen = 0;
	let text = 0;
	const stack: [unknown, number][] = [[value, 0]];
	while (stack.length > 0) {
		const [item, level] = stack.pop()!;
		if (++seen > nodes) return false;
		if (item === null || typeof item === 'boolean') continue;
		if (typeof item === 'number') {
			if (!Number.isFinite(item)) return false;
			continue;
		}
		if (typeof item === 'string') {
			text += item.length;
			if (text > units) return false;
			continue;
		}
		if (typeof item !== 'object' || level + 1 > depth) return false;
		if (Array.isArray(item)) {
			for (const entry of item) stack.push([entry, level + 1]);
			continue;
		}
		const prototype = Object.getPrototypeOf(item);
		if (prototype !== Object.prototype && prototype !== null) return false;
		for (const [key, entry] of Object.entries(item)) {
			text += key.length;
			if (text > units) return false;
			stack.push([entry, level + 1]);
		}
	}
	return true;
}

/**
 * Run one named rule on a value. This is the TypeScript implementation that the shared rule fixtures test.
 *
 * @example
 * ```ts
 * import { check } from '@okikio/schema/contract';
 * check({ name: 'rfc3339-instant' }, '2026-02-29T00:00:00Z'); // false: 2026 is not a leap year
 * ```
 */
export function check(rule: RuleType, value: unknown): boolean {
	switch (rule.name) {
		case 'rfc3339-instant':
			return isInstant(value);
		case 'safe-integer':
			return Number.isSafeInteger(value) && (rule.minimum === undefined || (value as number) >= rule.minimum) &&
				(rule.maximum === undefined || (value as number) <= rule.maximum);
		case 'integer-string':
			return typeof value === 'string' && INTEGER.test(value);
		case 'decimal-string':
			return isDecimal(value, rule);
		case 'length':
			return typeof value === 'string' && (rule.minimum === undefined || value.length >= rule.minimum) &&
				(rule.maximum === undefined || value.length <= rule.maximum);
		case 'json':
			return bounded(value, rule);
		default:
			throw new TypeError(`Unknown contract rule ${JSON.stringify((rule as { name: unknown }).name)}.`);
	}
}

/** Build a reader that runs one rule and projects its JSON Schema with the rule attached in contract mode. */
function ruled<Value>(
	rule: RuleType,
	message: string,
	shape: Record<string, unknown>,
): JsonReader<Value, Value> {
	const frozen = Object.freeze({ ...rule });
	return build(
		(value) => {
			if (!check(frozen, value)) reject(message);
			return value as Value;
		},
		true,
		(_io, options) => marking(options) ? { ...shape, 'x-rule': { ...frozen } } : { ...shape },
	);
}

/** Check bounds of a numeric rule parameter. */
function bound(value: number | undefined, name: string): void {
	if (value !== undefined && !Number.isSafeInteger(value)) throw new TypeError(`${name} must be a safe integer.`);
}

/**
 * Read an RFC 3339 instant and keep its exact text, fraction included.
 *
 * @example
 * ```ts
 * import * as contract from '@okikio/schema/contract';
 * contract.instant().parse('2026-11-30T12:00:00.123456789123Z');
 * ```
 */
export function instant(): JsonReader<string, string> {
	return ruled({ name: 'rfc3339-instant' }, 'Expected an RFC 3339 instant with an offset.', {
		type: 'string',
		format: 'date-time',
	});
}

/** Read a safe integer, optionally inside inclusive bounds. */
export function safeInteger(options: { readonly minimum?: number; readonly maximum?: number } = {}): JsonReader<
	number,
	number
> {
	bound(options.minimum, 'minimum');
	bound(options.maximum, 'maximum');
	const rule: RuleType = {
		name: 'safe-integer',
		...(options.minimum === undefined ? {} : { minimum: options.minimum }),
		...(options.maximum === undefined ? {} : { maximum: options.maximum }),
	};
	return ruled(rule, 'Expected a safe integer inside the declared bounds.', {
		type: 'integer',
		minimum: options.minimum ?? -Number.MAX_SAFE_INTEGER,
		maximum: options.maximum ?? Number.MAX_SAFE_INTEGER,
	});
}

/**
 * Read base-10 integer text of any size, for exact integers above 2^53 that a JSON number cannot hold.
 *
 * @example
 * ```ts
 * import * as contract from '@okikio/schema/contract';
 * contract.integer().parse('123456789012345678901234567890');
 * ```
 */
export function integer(): JsonReader<string, string> {
	return ruled({ name: 'integer-string' }, 'Expected base-10 integer text.', {
		type: 'string',
		pattern: INTEGER.source,
	});
}

/**
 * Read base-10 decimal text, for exact values that a binary float cannot hold.
 *
 * `digits` limits the digits before and after the point together, and `scale` limits the digits after the point. A
 * sign and the point do not count. Without a limit, the text can have any length.
 *
 * @example
 * ```ts
 * import * as contract from '@okikio/schema/contract';
 * contract.decimal({ digits: 38, scale: 2 }).parse('-12.50');
 * ```
 *
 * @throws {RangeError} When a limit is negative, or `scale` is larger than `digits`.
 */
export function decimal(
	options: { readonly digits?: number; readonly scale?: number } = {},
): JsonReader<string, string> {
	bound(options.digits, 'digits');
	bound(options.scale, 'scale');
	if ((options.digits ?? 0) < 0 || (options.scale ?? 0) < 0) throw new RangeError('Digit limits are not negative.');
	if (options.digits !== undefined && options.scale !== undefined && options.scale > options.digits) {
		throw new RangeError('scale cannot be larger than digits.');
	}
	const rule: RuleType = {
		name: 'decimal-string',
		...(options.digits === undefined ? {} : { digits: options.digits }),
		...(options.scale === undefined ? {} : { scale: options.scale }),
	};
	const unbounded = options.digits === undefined && options.scale === undefined;
	const message = unbounded
		? 'Expected base-10 decimal text.'
		: `Expected base-10 decimal text with at most ${options.digits ?? 'any'} digits and ${
			options.scale ?? 'any'
		} fraction digits.`;
	return ruled(rule, message, { type: 'string', pattern: DECIMAL.source });
}

/** Read a string whose length in UTF-16 code units is inside inclusive bounds. */
export function length(options: { readonly minimum?: number; readonly maximum?: number }): JsonReader<string, string> {
	bound(options.minimum, 'minimum');
	bound(options.maximum, 'maximum');
	if ((options.minimum ?? 0) < 0 || (options.maximum ?? 0) < 0) throw new RangeError('Length bounds are not negative.');
	const rule: RuleType = {
		name: 'length',
		...(options.minimum === undefined ? {} : { minimum: options.minimum }),
		...(options.maximum === undefined ? {} : { maximum: options.maximum }),
	};
	return ruled(rule, 'String length is outside the declared bounds.', { type: 'string' });
}

/**
 * Read an open enum: the known values are listed, and any other string stays readable, so a newer writer that adds a
 * value does not break this reader. Code that must act on a value compares it with the known list.
 */
export function open<const Values extends readonly [string, ...string[]]>(
	values: Values,
): JsonReader<string, string> {
	if (!Array.isArray(values) || values.length === 0 || values.some((value) => typeof value !== 'string')) {
		throw new TypeError('An open enum needs at least one string value.');
	}
	const known = Object.freeze([...values]);
	return build(
		(value) => {
			if (typeof value !== 'string') reject('Expected a string.');
			return value;
		},
		true,
		(_io, options) => marking(options) ? { type: 'string', 'x-enum': [...known] } : { type: 'string' },
	);
}

/** Read a JSON value inside depth, node and UTF-16 unit limits. Same as `schema.json()`, named here for contracts. */
export function json(options: JsonOptions = {}): JsonReader<JsonValue, JsonValue> {
	return schema.json(options);
}
