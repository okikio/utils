/** Preserve numeric meaning while combining arithmetic states. @module */
import type { NumericOptions } from './measure.ts';

/** Arithmetic state retains its input kind; decimal scale never implies floating-point conversion. */
export type QuantityType =
	| Readonly<{ kind: 'number'; value: number }>
	| Readonly<{ kind: 'integer'; value: bigint }>
	| Readonly<{ kind: 'decimal'; coefficient: bigint; scale: number }>;
/** An exact quotient. Consumers choose a rounding policy when formatting it as a decimal. */
export interface RationalType {
	/** Signed numerator reduced with the denominator. */
	readonly numerator: bigint;
	/** Positive denominator. */
	readonly denominator: bigint;
}

/** Bound exact arithmetic independently of the number of source records. */
const maximumDigits = 4096;

/** Admit a finite number, bounded integer or explicitly requested decimal text. */
export function read(input: unknown, options: NumericOptions = {}): QuantityType {
	if (options.format === 'decimal') {
		if (typeof input === 'bigint' || (typeof input === 'number' && Number.isSafeInteger(input))) input = String(input);
		if (typeof input !== 'string' || input.length > maximumDigits || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(input)) {
			throw new TypeError('Exact decimal calculations require base-ten text or an exact integer.');
		}
		const [whole, fraction = ''] = input.split('.');
		if (fraction.length > (options.scale ?? 38)) throw new RangeError('A decimal input exceeds the declared scale.');
		return Object.freeze({ kind: 'decimal', coefficient: integer(BigInt(whole! + fraction)), scale: fraction.length });
	}
	if (typeof input === 'bigint') return Object.freeze({ kind: 'integer', value: integer(input) });
	if (typeof input === 'number' && Number.isFinite(input)) return Object.freeze({ kind: 'number', value: input });
	throw new TypeError('Numeric calculations require finite numbers or exact integers.');
}

/** Add compatible quantities. Mixed number/integer inputs reject instead of silently losing precision. */
export function add(left: QuantityType, right: QuantityType): QuantityType {
	if (left.kind === 'number' && right.kind === 'number') return read(finite(left.value + right.value));
	if (left.kind === 'integer' && right.kind === 'integer') return read(integer(left.value + right.value));
	if (left.kind === 'decimal' && right.kind === 'decimal') {
		const scale = Math.max(left.scale, right.scale);
		return Object.freeze({
			kind: 'decimal',
			coefficient: integer(coefficient(left, scale) + coefficient(right, scale)),
			scale,
		});
	}
	throw new TypeError('A calculation cannot mix number, integer and decimal representations.');
}

/** Multiply compatible quantities without finalizing an intermediate weighted average. */
export function multiply(left: QuantityType, right: QuantityType): QuantityType {
	if (left.kind === 'number' && right.kind === 'number') return read(finite(left.value * right.value));
	if (left.kind === 'integer' && right.kind === 'integer') return read(integer(left.value * right.value));
	if (left.kind === 'decimal' && right.kind === 'decimal') {
		return Object.freeze({
			kind: 'decimal',
			coefficient: integer(left.coefficient * right.coefficient),
			scale: left.scale + right.scale,
		});
	}
	throw new TypeError('A weighted calculation requires matching value and weight representations.');
}

/** Compare quantities in one declared representation. */
export function compare(left: QuantityType, right: QuantityType): number {
	let a: number | bigint;
	let b: number | bigint;
	if (left.kind === 'decimal' && right.kind === 'decimal') {
		const scale = Math.max(left.scale, right.scale);
		a = coefficient(left, scale);
		b = coefficient(right, scale);
	} else if (left.kind === right.kind && left.kind !== 'decimal' && right.kind !== 'decimal') {
		a = left.value;
		b = right.value;
	} else throw new TypeError('A calculation cannot compare different numeric representations.');
	if (a < b) return -1;
	return a > b ? 1 : 0;
}

/** Construct a count using an existing arithmetic representation. */
export function count(value: number, sample: QuantityType): QuantityType {
	if (!Number.isSafeInteger(value) || value < 0) {
		throw new RangeError('An aggregation count must be a nonnegative safe integer.');
	}
	if (sample.kind === 'number') return read(value);
	if (sample.kind === 'integer') return read(BigInt(value));
	return Object.freeze({ kind: 'decimal', coefficient: BigInt(value), scale: 0 });
}

/** Read a nonnegative weight, allowing safe integer number weights for exact integer samples. */
export function weight(input: unknown, sample: QuantityType, options: NumericOptions): QuantityType {
	if (sample.kind === 'integer' && typeof input === 'number' && Number.isSafeInteger(input)) input = BigInt(input);
	const result = read(input, options);
	if (compare(result, count(0, sample)) < 0) throw new RangeError('A calculation weight cannot be negative.');
	return result;
}

/** Return the original arithmetic kind; exact decimal output retains a meaningful scale. */
export function value(input: QuantityType): number | bigint | string {
	if (input.kind !== 'decimal') return input.value;
	const negative = input.coefficient < 0n;
	const text = (negative ? -input.coefficient : input.coefficient).toString().padStart(input.scale + 1, '0');
	return (negative ? '-' : '') +
		(input.scale === 0 ? text : text.slice(0, -input.scale) + '.' + text.slice(-input.scale));
}

/** Finalize a quotient only at the reporting edge. A zero denominator has no average. */
export function divide(numerator: QuantityType, denominator: QuantityType): number | RationalType | null {
	if (compare(denominator, count(0, denominator)) === 0) return null;
	if (numerator.kind === 'number' && denominator.kind === 'number') return finite(numerator.value / denominator.value);
	let a: bigint;
	let b: bigint;
	if (numerator.kind === 'integer' && denominator.kind === 'integer') {
		a = numerator.value;
		b = denominator.value;
	} else if (numerator.kind === 'decimal' && denominator.kind === 'decimal') {
		const scale = Math.max(numerator.scale, denominator.scale);
		a = coefficient(numerator, scale);
		b = coefficient(denominator, scale);
	} else throw new TypeError('An average requires matching numeric representations.');
	let x = a < 0n ? -a : a;
	let y = b < 0n ? -b : b;
	while (y !== 0n) {
		const remainder = x % y;
		x = y;
		y = remainder;
	}
	return Object.freeze({ numerator: a / x * (b < 0n ? -1n : 1n), denominator: (b < 0n ? -b : b) / x });
}

/** Rescale exact decimal coefficients without rounding. */
function coefficient(value: Extract<QuantityType, { kind: 'decimal' }>, scale: number): bigint {
	return integer(value.coefficient * 10n ** BigInt(scale - value.scale));
}

/** Reject floating-point overflow instead of exporting an invalid metric. */
function finite(value: number): number {
	if (!Number.isFinite(value)) throw new RangeError('A numeric aggregation overflowed its finite representation.');
	return value;
}

/** Bound retained exact arithmetic; never convert a large integer through Number. */
function integer(value: bigint): bigint {
	if (value.toString().length > maximumDigits) {
		throw new RangeError('An exact aggregation exceeds its integer digit budget.');
	}
	return value;
}
