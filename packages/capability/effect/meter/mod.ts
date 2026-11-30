/**
 * Record one named usage fact through the operation's configured effect recipient.
 * For example, a download can report 2048 accepted bytes. The meter names the quantity and
 * unit; application policy decides pricing, access and where to keep the resulting record.
 *
 * A reading is one occurrence of that measurement. Give it a stable key so its recipient can
 * recognize repeated submission. The recipient must implement deduplication and storage.
 * An in-memory counter alone does not prove that an audit or billing service accepted it.
 *
 * The example's recipient accepts readings in memory. It demonstrates validation and acceptance;
 * it does not create a persistent ledger or a billing backend.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as effect from '@okikio/capability/effect';
 * import * as meter from '@okikio/capability/effect/meter';
 * import { MeterReadingSchema } from '@okikio/capability/effect/meter';
 * import * as schema from '@okikio/schema';
 * const Bytes = meter.define({ id: 'download.bytes', unit: 'byte', aggregation: 'sum' });
 * await using owner = context.create({ id: 'download' });
 * const ctx = effect.scope(owner, {
 *   effects: [meter.effect(Bytes)], emitter: { async emit() {} },
 * });
 * const occurrence = await meter.record(ctx, Bytes, 2048, { key: 'download:asset-1' });
 * console.log((await schema.parse(MeterReadingSchema, occurrence.value)).value);
 * ```
 *
 * @module
 */
import * as catalogCore from '@okikio/collection/catalog';
import type { DefinitionInput as CatalogDefinitionInput } from '@okikio/collection/catalog';
import type { EffectContext, EffectOccurrence } from '../mod.ts';
import * as effects from '../mod.ts';
import {
	assertScale,
	DECIMAL_DIGITS,
	DECIMAL_PATTERN,
	INTEGER_PATTERN,
	MeterReadingSchema,
	readingSchema,
} from './schema.ts';
import type { MeterValueReadingType, MeterValueType } from './schema.ts';
import type {
	MeterCatalog,
	MeterDefinition,
	MeterInputValueType,
	MeterOptions,
	MeterOutputValueType,
	MeterRecordOptions,
	MeterSelection,
	MeterValueKindType,
} from './types.ts';

/** Define one immutable meter contract without starting a measurement sink. */
export function define(input: MeterOptions): MeterDefinition {
	assertIdentifier(input.id);
	const kind = input.value ?? 'number';
	if (kind !== 'number' && kind !== 'integer' && kind !== 'decimal') {
		throw new TypeError(`Invalid meter value kind ${JSON.stringify(kind)}.`);
	}
	if (kind === 'decimal') {
		if (input.scale === undefined) throw new TypeError('A decimal meter requires a scale.');
		assertScale(input.scale);
	} else if (input.scale !== undefined) {
		throw new TypeError('Only a decimal meter accepts a scale.');
	}
	const effect = effects.define({
		id: `meter:${input.id}`,
		description: input.description === undefined ? `Records ${input.id}.` : `Records ${input.description}`,
		value: readingSchema(kind, input.scale),
	});
	return Object.freeze({ kind: 'meter', ...input, value: kind, effect });
}

/** Create a named immutable meter catalog. */
export function catalog<
	const Namespace extends string,
	const Entries extends Readonly<Record<PropertyKey, MeterDefinition>>,
>(
	namespace: Namespace,
	entries: Entries,
): MeterCatalog<Entries> {
	return catalogCore.create(namespace, entries);
}

/** Select a key-preserving meter catalog subset. */
export function select<
	const Entries extends Readonly<Record<PropertyKey, MeterDefinition>>,
	const Keys extends readonly (keyof Entries & string)[],
>(source: MeterCatalog<Entries>, keys: Keys): MeterSelection<Entries[Keys[number]], Pick<Entries, Keys[number]>> {
	return catalogCore.select(source, keys);
}

/** Compose meter definitions, catalogs, selections, and nested arrays. */
export function compose<Entry extends MeterDefinition>(
	...input: readonly CatalogDefinitionInput<Entry>[]
): readonly Entry[] {
	return catalogCore.compose(...input);
}

/** Return the exact declared effect definition used to record this meter. */
export function effect(definition: MeterDefinition): import('@okikio/capability/effect').EffectDefinition {
	assertDefinition(definition);
	return definition.effect;
}

/**
 * Record one measurement as an effect announcement.
 *
 * The occurrence time comes from the execution context clock, not ambient
 * `Date.now()`, so tests and replay-aware hosts can control time consistently.
 * Resolution means the effect owner accepted responsibility for the fact.
 */
export async function record(
	ctx: EffectContext,
	definition: MeterDefinition,
	value: MeterInputValueType,
	options: MeterRecordOptions,
): Promise<EffectOccurrence> {
	assertDefinition(definition);
	const reading = build(definition, value, ctx.clock.now().toString(), options);
	return await effects.emit(ctx, definition.effect, reading, { key: options.key });
}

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
	assertDefinition(definition);
	const kind = definition.value ?? 'number';
	if (kind === 'number') {
		if (typeof value !== 'number' || !Number.isFinite(value)) {
			throw new TypeError(`Meter ${definition.id} records finite numbers.`);
		}
		return value;
	}
	if (kind === 'integer') {
		const exact = integer(definition.id, value);
		return exact >= BigInt(Number.MIN_SAFE_INTEGER) && exact <= BigInt(Number.MAX_SAFE_INTEGER)
			? Number(exact)
			: exact.toString();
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
	assertDefinition(definition);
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

/** Build one wire reading. Text values mark the reading as revision 2. */
function build(
	definition: MeterDefinition,
	input: MeterInputValueType,
	at: string,
	options: MeterRecordOptions,
): MeterValueReadingType {
	const wire = encodeValue(definition, input);
	return {
		value: wire,
		at,
		...(options.attributes === undefined ? {} : { attributes: options.attributes }),
		...(typeof wire === 'string' ? { revision: 2 as const } : {}),
	};
}

/** One authored reading; unit must match the selected meter, including an absent unit. */
export interface BatchReadingType extends MeterRecordOptions {
	/** Measurement in a form the meter's value kind accepts. */
	readonly value: MeterInputValueType;
	/** Explicit measurement unit; never converted implicitly. */
	readonly unit?: string;
}

/** Accepted prefix remains authoritative even when a later sink call rejects. */
export type BatchResultType =
	| Readonly<{ status: 'accepted'; accepted: readonly EffectOccurrence[] }>
	| Readonly<{ status: 'partial'; accepted: readonly EffectOccurrence[]; rejectedIndex: number; error: unknown }>;

/** Explicit scan and wire budgets; JSON encoding itself may allocate before its byte count is checked. */
export interface BatchOptionsType {
	/** Largest number of authored readings, counting duplicate keys. */
	readonly maximumItems: number;
	/** Total UTF-8 bytes across individually encoded effect envelopes. */
	readonly maximumBytes: number;
}

/**
 * Validate and encode the entire bounded input before the first sink call, then
 * deliver sequentially through the existing effect owner. Encoded bytes count
 * each JSON envelope's UTF-8 bytes, without array separators. Preflight failures
 * throw without delivery. Sink failure returns the exact accepted prefix and
 * error, including cancellation during delivery; no rollback, retry or replay is implied. Duplicate keys are retained in
 * order: the sink owns idempotent acceptance and cross-batch conflict policy.
 */
export async function recordBatch(
	ctx: EffectContext,
	definition: MeterDefinition,
	readings: Iterable<BatchReadingType>,
	options: BatchOptionsType,
): Promise<BatchResultType> {
	assertDefinition(definition);
	for (const value of [options.maximumItems, options.maximumBytes]) {
		if (!Number.isSafeInteger(value) || value < 1) {
			throw new RangeError('Meter batch limits must be positive safe integers.');
		}
	}
	const occurrences: EffectOccurrence[] = [];
	const encoder = new TextEncoder();
	let bytes = 0;
	for (const reading of readings) {
		if (occurrences.length >= options.maximumItems) throw new RangeError('Meter batch exceeds maximumItems.');
		if (reading.unit !== definition.unit) {
			throw new TypeError('Meter batch reading unit does not match its definition.');
		}
		const occurrence = await effects.create(
			definition.effect,
			build(definition, reading.value, ctx.clock.now().toString(), reading),
			{ key: reading.key },
		);
		bytes += encoder.encode(JSON.stringify(await effects.encode(occurrence))).byteLength;
		if (bytes > options.maximumBytes) throw new RangeError('Meter batch exceeds maximumBytes.');
		occurrences.push(occurrence);
	}
	const accepted: EffectOccurrence[] = [];
	for (const [index, occurrence] of occurrences.entries()) {
		try {
			accepted.push(await effects.emit(ctx, occurrence));
		} catch (error) {
			return Object.freeze({ status: 'partial', accepted: Object.freeze(accepted), rejectedIndex: index, error });
		}
	}
	return Object.freeze({ status: 'accepted', accepted: Object.freeze(accepted) });
}

/** Return whether a value is an exact meter definition. */
function isDefinition(value: unknown): value is MeterDefinition {
	return typeof value === 'object' && value !== null &&
		(value as { readonly kind?: unknown }).kind === 'meter' &&
		typeof (value as { readonly id?: unknown }).id === 'string' &&
		(value as { readonly effect?: unknown }).effect !== undefined;
}

/** Reject a malformed meter before it reaches runtime measurement code. */
function assertDefinition(value: MeterDefinition): void {
	if (!isDefinition(value)) throw new TypeError('Meter operation requires a meter definition.');
}

/** Reject an invalid stable meter identifier before definition creation. */
function assertIdentifier(id: string): void {
	if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(id)) throw new TypeError(`Invalid meter id ${JSON.stringify(id)}.`);
}

export type {
	MeterCatalog,
	MeterDefinition,
	MeterAggregationType,
	MeterDefinitions,
	MeterInputValueType,
	MeterOptions,
	MeterOutputValueType,
	MeterReadingType,
	MeterRecordOptions,
	MeterSelection,
	MeterValueKindType,
	MeterValueReadingType,
	MeterValueType,
} from './types.ts';

export { MeterReadingSchema, readingSchema };
