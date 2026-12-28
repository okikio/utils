/**
 * Convert meter values between the forms code uses and the exact forms the wire carries.
 *
 * @module
 */
import { DECIMAL_DIGITS, DECIMAL_PATTERN, INTEGER_PATTERN } from './schema.ts';
import type { MeterValueReadingType, MeterValueType } from './schema.ts';
import type { MeterDefinition, MeterInputValueType, MeterOutputValueType, MeterValueKindType } from './types.ts';

/**
 * Convert one value to its exact wire form for a meter.
 *
 * An `integer` meter accepts a safe integer number, a bigint, or base-10 integer text. The result is a JSON number
 * when the value is a safe integer, and base-10 text otherwise. A `decimal` meter accepts decimal text, a bigint, or a
 * safe integer number, and always gives text. A `number` meter accepts only a finite number, as before.
 *
 * @throws {TypeError} When the value has the wrong type or a fraction where the kind allows none.
 * @throws {RangeError} When a decimal value has too many digits for the meter.
 */
export function encodeValue(definition: MeterDefinition, value: MeterInputValueType): MeterValueType {
	assertMeter(definition);
	const kind = definition.value ?? 'number';
	if (kind === 'number') {
		if (typeof value !== 'number' || !Number.isFinite(value)) {
			throw new TypeError(`Meter ${definition.id} records finite numbers.`);
		}
		return value;
	}
	if (kind === 'integer') {
		const exact = integer(definition.id, value);
		const fitsNumber = exact >= BigInt(Number.MIN_SAFE_INTEGER) && exact <= BigInt(Number.MAX_SAFE_INTEGER);
		return fitsNumber ? Number(exact) : exact.toString();
	}
	const text = typeof value === 'string' ? value : integer(definition.id, value).toString();
	if (!DECIMAL_PATTERN.test(text)) throw new TypeError(`Meter ${definition.id} records base-10 decimal text.`);
	const unsigned = text.startsWith('-') ? text.slice(1) : text;
	const [whole = '', fraction = ''] = unsigned.split('.');
	if (whole.length + fraction.length > DECIMAL_DIGITS || fraction.length > (definition.scale ?? 0)) {
		throw new RangeError(
			`Meter ${definition.id} allows ${DECIMAL_DIGITS} digits and ${definition.scale ?? 0} fraction digits.`,
		);
	}
	return text;
}

/**
 * Read the exact value of a checked reading.
 *
 * An `integer` meter gives a bigint for both wire forms. A `decimal` meter gives its text unchanged. A `number`
 * meter gives the number.
 */
export function value<Kind extends MeterValueKindType>(
	definition: MeterDefinition & { readonly value: Kind },
	reading: Pick<MeterValueReadingType, 'value'>,
): MeterOutputValueType<Kind> {
	assertMeter(definition);
	const kind = definition.value ?? 'number';
	if (kind === 'integer') return integer(definition.id, reading.value) as MeterOutputValueType<Kind>;
	if (kind === 'decimal') {
		if (typeof reading.value !== 'string') throw new TypeError(`Meter ${definition.id} readings hold decimal text.`);
		return reading.value as MeterOutputValueType<Kind>;
	}
	if (typeof reading.value !== 'number') throw new TypeError(`Meter ${definition.id} readings hold numbers.`);
	return reading.value as MeterOutputValueType<Kind>;
}

/** Return the exact integer of a number, bigint or text, or throw when it has a fraction. */
function integer(id: string, value: MeterInputValueType): bigint {
	if (typeof value === 'bigint') return value;
	if (typeof value === 'number') {
		if (!Number.isSafeInteger(value)) {
			throw new TypeError(`Meter ${id} records safe integer numbers; use a bigint or text above 2^53.`);
		}
		return BigInt(value);
	}
	if (typeof value === 'string' && INTEGER_PATTERN.test(value)) return BigInt(value);
	throw new TypeError(`Meter ${id} records integers.`);
}

/** Reject a value that is not a meter definition. */
function assertMeter(definition: MeterDefinition): void {
	if (definition === null || typeof definition !== 'object' || definition.kind !== 'meter') {
		throw new TypeError('Meter value conversion requires a meter definition.');
	}
}
