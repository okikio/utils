/** Owned validation, inference and Standard JSON Schema projection for meter values. @module */
import * as schema from '@okikio/schema';
import * as wire from '@okikio/schema/wire';
import { temporal } from '@okikio/duration/temporal';

/**
 * A reading keeps its original RFC 3339 spelling and fractional precision.
 * The lexical profile requires seconds and an explicit offset. Temporal checks
 * the calendar and time without Date's rollover of impossible days or hour 24.
 * Leap-second spellings remain unsupported, matching the epoch-time contract.
 */
const TimestampSchema: schema.JsonReader<string, string> = schema.refine(
	schema.string({
		pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u,
	}),
	(value) => {
		// RFC 3339 permits more than Temporal's nine fractional digits. The
		// fraction is already lexical text; omit it only for calendar validity.
		const offset = value.endsWith('Z') ? 'Z' : value.slice(-6);
		try {
			temporal.Instant.from(value.slice(0, 19) + offset);
			return true;
		} catch {
			return false;
		}
	},
	'Meter timestamp must be an RFC 3339 date-time with an offset.',
);

/** The counter interval is independent of the instant when the recipient receives the reading. */
const MeasurementSchema = schema.optional(wire.object({
	from: TimestampSchema,
	to: TimestampSchema,
	scope: schema.union([schema.literal('process'), schema.literal('cgroup')]),
}));

/** Preserve why a dimension could not contribute to a group without changing its raw value. */
const IssuesSchema = schema.optional(schema.record(
	schema.string(),
	schema.union([
		schema.literal('missing'),
		schema.literal('invalid'),
		schema.literal('overflow'),
	]),
));

/**
 * One contract supplies runtime validation, TypeScript inference and portable JSON Schema.
 *
 * A reading is stored data, so the reader keeps fields it does not know. A newer writer that adds a field does not
 * make an older reader fail. `record()` writes only the declared fields.
 */
export const MeterReadingSchema: schema.ObjectReader<
	{
		readonly value: schema.JsonReader<number, number>;
		readonly measurement: schema.JsonReader<MeterValueReadingType['measurement'], MeterValueReadingType['measurement']>;
		readonly issues: schema.JsonReader<MeterValueReadingType['issues'], MeterValueReadingType['issues']>;
		readonly at: schema.JsonReader<string, string>;
		readonly attributes: schema.JsonReader<
			Partial<Record<string, string | number | boolean>> | undefined,
			Partial<Record<string, string | number | boolean>> | undefined
		>;
	},
	'preserve'
> = wire.object({
	value: schema.number(),
	/** Observation instant with an explicit offset; original fractional text remains unchanged. */
	at: TimestampSchema,
	measurement: MeasurementSchema,
	issues: IssuesSchema,
	attributes: schema.optional(schema.record(
		schema.string(),
		schema.union([
			schema.string(),
			schema.number(),
			schema.boolean(),
		]),
	)),
});

/** Application value accepted for a measured effect. */
export type MeterReadingType = schema.Output<typeof MeterReadingSchema>;

/**
 * How a meter keeps its values exact.
 *
 * - `number`: a finite JavaScript number. Old definitions use this kind when they declare no kind.
 * - `integer`: an exact integer. A safe integer travels as a JSON number; a larger one travels as base-10 text.
 * - `decimal`: an exact base-10 value that always travels as text, with at most 38 digits.
 */
export type MeterValueKindType = 'number' | 'integer' | 'decimal';

/** Value of one reading on the wire. Text values carry exact integers above 2^53 and every decimal. */
export type MeterValueType = number | string;

/** Largest count of digits in a decimal value, before and after the point together. */
export const DECIMAL_DIGITS = 38;

/** Base-10 integer text without a plus sign or leading zeros. */
export const INTEGER_PATTERN: RegExp = /^-?(?:0|[1-9]\d*)$/u;

/** Base-10 decimal text without a plus sign, an exponent or leading zeros. */
export const DECIMAL_PATTERN: RegExp = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u;

/** An integer value: a safe JSON integer, or base-10 text for a value of any size. */
export const IntegerValueSchema: schema.JsonReader<number | string, number | string> = schema.union([
	schema.number({ integer: true, minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
	schema.string({ pattern: INTEGER_PATTERN }),
]);

/** Count the digits of decimal text that already matches DECIMAL_PATTERN. */
function digits(value: string): { readonly total: number; readonly fraction: number } {
	const unsigned = value.startsWith('-') ? value.slice(1) : value;
	const [whole = '', fraction = ''] = unsigned.split('.');
	return { total: whole.length + fraction.length, fraction: fraction.length };
}

/** Return the decimal value schema for one fixed scale. */
export function decimalValue(scale: number): schema.JsonReader<string, string> {
	assertScale(scale);
	return schema.refine(
		schema.string({ pattern: DECIMAL_PATTERN, maxLength: DECIMAL_DIGITS + 2 }),
		(value) => {
			const count = digits(value);
			return count.total <= DECIMAL_DIGITS && count.fraction <= scale;
		},
		`Decimal meter value must have at most ${DECIMAL_DIGITS} digits and ${scale} fraction digits.`,
	);
}

/** Reject a scale that is not an integer from 0 to 38. */
export function assertScale(scale: number): void {
	if (!Number.isSafeInteger(scale) || scale < 0 || scale > DECIMAL_DIGITS) {
		throw new RangeError(`Meter scale must be an integer from 0 to ${DECIMAL_DIGITS}.`);
	}
}

/** Attribute values accepted on a reading. */
const AttributesSchema = schema.optional(schema.record(
	schema.string(),
	schema.union([
		schema.string(),
		schema.number(),
		schema.boolean(),
	]),
));

/**
 * Return the reading schema for one value kind.
 *
 * A reading with a text value has `revision: 2`. A reader that knows only revision 1 sees the field and the text value,
 * and fails on that record instead of reading a wrong number.
 */
export function readingSchema(kind: MeterValueKindType, scale?: number): schema.JsonReader<
	MeterValueReadingType,
	MeterValueReadingType
> {
	if (kind === 'number') return MeterReadingSchema as schema.JsonReader<MeterValueReadingType, MeterValueReadingType>;
	const value = kind === 'integer' ? IntegerValueSchema : decimalValue(scale ?? 0);
	return wire.object({
		value,
		at: TimestampSchema,
		measurement: MeasurementSchema,
		issues: IssuesSchema,
		attributes: AttributesSchema,
		revision: schema.optional(schema.literal(2)),
	}) as schema.JsonReader<MeterValueReadingType, MeterValueReadingType>;
}

/** A reading of any value kind, as it travels on the wire. */
export interface MeterValueReadingType {
	/** Measured value. Text holds an exact integer above 2^53 or a decimal. */
	readonly value: MeterValueType;
	/** Observation instant with an explicit offset. */
	readonly at: string;
	/** Original counter interval and source, when the reading comes from a usage delta. */
	readonly measurement?: { readonly from: string; readonly to: string; readonly scope: 'process' | 'cgroup' };
	/** Diagnostics at recording time. These remain historical even if the declaration later changes. */
	readonly issues?: Readonly<Partial<Record<string, 'missing' | 'invalid' | 'overflow'>>>;
	/** Bounded dimensions of this reading. */
	readonly attributes?: Partial<Record<string, string | number | boolean>>;
	/** Present as 2 when `value` is text. Absent readings are revision 1. */
	readonly revision?: 2;
}
