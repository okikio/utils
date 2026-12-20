/** Declare calculations without allocating state or reading observations. @module */
import * as schema from '@okikio/schema';

/** A logical selection field, independent of a physical database column. */
const FieldSchema = schema.string({ minLength: 1, maxLength: 512 });
/** Exact decimal text is opt-in so ordinary categorical strings stay categorical. */
const FormatSchema = schema.optional(schema.literal('decimal'));
/** Bound exact decimal arithmetic before constructing large integer coefficients. */
const ScaleSchema = schema.optional(schema.number({ integer: true, minimum: 0, maximum: 38 }));
/** Bound retained categories or samples independently of the group budget. */
const LimitSchema = schema.number({ integer: true, minimum: 1, maximum: 1_000_000 });

/** Own the portable fields shared by arithmetic calculations. */
function numeric<const Kind extends string>(kind: Kind) {
	return schema.object({
		kind: schema.literal(kind),
		field: schema.optional(FieldSchema),
		format: FormatSchema,
		scale: ScaleSchema,
	});
}

/** Executable contract for portable calculation descriptors. */
const MeasureSchema: schema.JsonReader<MeasureType> = schema.union([
	schema.object({ kind: schema.literal('count'), field: schema.optional(FieldSchema) }),
	numeric('sum'),
	numeric('min'),
	numeric('max'),
	numeric('average'),
	schema.object({ kind: schema.literal('last'), field: schema.optional(FieldSchema) }),
	schema.object({
		kind: schema.literal('weighted-average'),
		field: schema.optional(FieldSchema),
		weight: FieldSchema,
		format: FormatSchema,
		scale: ScaleSchema,
	}),
	schema.object({ kind: schema.literal('distinct'), field: schema.optional(FieldSchema), maximumValues: LimitSchema }),
	schema.object({ kind: schema.literal('frequency'), field: schema.optional(FieldSchema), maximumValues: LimitSchema }),
	schema.object({
		kind: schema.literal('histogram'),
		field: schema.optional(FieldSchema),
		boundaries: schema.array(schema.number()),
	}),
	schema.object({
		kind: schema.literal('percentile'),
		field: schema.optional(FieldSchema),
		probability: schema.number({ minimum: 0, maximum: 1 }),
		maximumValues: LimitSchema,
	}),
]);

/** Public descriptors own immutable bucket boundaries as well as immutable fields. */
export type MeasureType =
	| MeasureDescriptor<'count' | 'last', string>
	| MeasureDescriptor<'sum' | 'min' | 'max' | 'average', string, NumericOptions>
	| MeasureDescriptor<'weighted-average', string, NumericOptions & { readonly weight: string }>
	| MeasureDescriptor<'distinct' | 'frequency', string, { readonly maximumValues: number }>
	| MeasureDescriptor<'histogram', string, { readonly boundaries: readonly number[] }>
	| MeasureDescriptor<'percentile', string, { readonly probability: number; readonly maximumValues: number }>;
/** Named calculations evaluated over the same selected observations. */
export type MeasuresType = Readonly<Record<string, MeasureType>>;
/** Explicit exact-decimal input policy. Numbers and bigints otherwise retain their kinds. */
export interface NumericOptions {
	/** Accept base-ten decimal text and return exact decimal results. */
	readonly format?: 'decimal';
	/** Maximum decimal places in each input; no rounding occurs. @default 38 */
	readonly scale?: number;
}
/** A finite budget whose overflow rejects instead of returning a misleading exact result. */
export interface ValueLimitOptions {
	/** Maximum retained distinct values, or samples for percentile. @default 4096 */
	readonly maximumValues?: number;
}

/** A calculation retains the literal source field selected by its author. */
export type MeasureDescriptor<Kind extends string, Field extends string, Options = unknown> = Kind extends string
	? Readonly<{ kind: Kind; field?: Field } & Options>
	: never;

/** Count observations, or present field values when a field is supplied. */
export function count<const Field extends string = never>(field?: Field): MeasureDescriptor<'count', Field> {
	return Object.freeze({ kind: 'count' as const, ...(field === undefined ? {} : { field }) });
}

/** Sum finite numbers, exact integers, or explicitly declared decimal text. */
export function sum<const Field extends string = never>(
	field?: Field,
	options: NumericOptions = {},
): MeasureDescriptor<'sum', Field, NumericOptions> {
	return Object.freeze({ kind: 'sum' as const, ...numberOptions(field, options) });
}

/** Select the least numeric value; an empty calculation returns null. */
export function min<const Field extends string = never>(
	field?: Field,
	options: NumericOptions = {},
): MeasureDescriptor<'min', Field, NumericOptions> {
	return Object.freeze({ kind: 'min' as const, ...numberOptions(field, options) });
}

/** Select the greatest numeric value; an empty calculation returns null. */
export function max<const Field extends string = never>(
	field?: Field,
	options: NumericOptions = {},
): MeasureDescriptor<'max', Field, NumericOptions> {
	return Object.freeze({ kind: 'max' as const, ...numberOptions(field, options) });
}

/** Retain a sum and count. Exact inputs produce a rational result instead of rounded division. */
export function average<const Field extends string = never>(
	field?: Field,
	options: NumericOptions = {},
): MeasureDescriptor<'average', Field, NumericOptions> {
	return Object.freeze({ kind: 'average' as const, ...numberOptions(field, options) });
}

/** Select the latest event time; equal times use the caller's explicit order key. */
export function last<const Field extends string = never>(field?: Field): MeasureDescriptor<'last', Field> {
	return Object.freeze({ kind: 'last' as const, ...(field === undefined ? {} : { field }) });
}

/** Retain the weighted sum and total weight so independently collected states can merge. */
export function weightedAverage<const Field extends string, const Weight extends string>(
	field: Field,
	options: NumericOptions & { readonly weight: Weight },
): MeasureDescriptor<'weighted-average', Field, NumericOptions & { weight: Weight }> {
	FieldSchema.parse(options.weight);
	return Object.freeze({ kind: 'weighted-average' as const, ...numberOptions(field, options), weight: options.weight });
}

/** Count distinct typed values. Object key order does not create additional categories. */
export function distinct<const Field extends string = never>(
	field?: Field,
	options: ValueLimitOptions = {},
): MeasureDescriptor<'distinct', Field, { maximumValues: number }> {
	return Object.freeze({
		kind: 'distinct' as const,
		...(field === undefined ? {} : { field }),
		maximumValues: limit(options),
	});
}

/** Count each typed value, including false, zero, null and structured values. */
export function frequency<const Field extends string = never>(
	field?: Field,
	options: ValueLimitOptions = {},
): MeasureDescriptor<'frequency', Field, { maximumValues: number }> {
	return Object.freeze({
		kind: 'frequency' as const,
		...(field === undefined ? {} : { field }),
		maximumValues: limit(options),
	});
}

/** Count samples in upper-inclusive buckets, plus a final bucket above the last boundary. */
export function histogram<const Field extends string = never>(
	field: Field | undefined,
	options: { readonly boundaries: readonly number[] },
): MeasureDescriptor<'histogram', Field, { boundaries: readonly number[] }> {
	if (options.boundaries.length > 256) throw new RangeError('A histogram allows at most 256 boundaries.');
	let previous = -Infinity;
	for (const boundary of options.boundaries) {
		if (!Number.isFinite(boundary) || boundary <= previous) {
			throw new TypeError('Histogram boundaries must be finite and strictly increasing.');
		}
		previous = boundary;
	}
	return Object.freeze({
		kind: 'histogram' as const,
		...(field === undefined ? {} : { field }),
		boundaries: Object.freeze([...options.boundaries]),
	});
}

/** Exact nearest-rank percentile of a bounded sample set; no sampling or truncation is implicit. */
export function percentile<const Field extends string = never>(
	field: Field | undefined,
	probability: number,
	options: ValueLimitOptions = {},
): MeasureDescriptor<'percentile', Field, { probability: number; maximumValues: number }> {
	if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
		throw new RangeError('A percentile probability must be between zero and one.');
	}
	return Object.freeze({
		kind: 'percentile' as const,
		...(field === undefined ? {} : { field }),
		probability,
		maximumValues: limit(options),
	});
}

/** Validate and copy one descriptor at the definition admission point. @internal */
export function prepare(input: unknown): MeasureType {
	const value = MeasureSchema.parse(input);
	if (value.kind === 'histogram') return histogram(value.field, value) as MeasureType;
	if ('scale' in value && value.scale !== undefined && value.format !== 'decimal') {
		throw new TypeError('A decimal scale requires format: decimal.');
	}
	return Object.freeze(value);
}

/** Validate arithmetic options without allocating calculation state. */
function numberOptions<Field extends string>(field: Field | undefined, options: NumericOptions) {
	if (field !== undefined) FieldSchema.parse(field);
	FormatSchema.parse(options.format);
	ScaleSchema.parse(options.scale);
	if (options.scale !== undefined && options.format !== 'decimal') {
		throw new TypeError('A decimal scale requires format: decimal.');
	}
	return {
		...(field === undefined ? {} : { field }),
		...(options.format === undefined ? {} : { format: options.format }),
		...(options.scale === undefined ? {} : { scale: options.scale }),
	};
}

/** Admit a finite retained-value budget. */
function limit(options: ValueLimitOptions): number {
	return LimitSchema.parse(options.maximumValues ?? 4096);
}
