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
import { declarations } from '../../attribute/definition.ts';
import { prepare, read } from '../../attribute/prepare.ts';
import type { AttributeIssue, AttributeUses, PreparedAttributes } from '../../attribute/types.ts';
import * as declared from './declared.ts';
import * as catalogCore from '@okikio/collection/catalog';
import type { DefinitionInput as CatalogDefinitionInput } from '@okikio/collection/catalog';
import type { EffectContext, EffectOccurrence } from '../mod.ts';
import * as effects from '../mod.ts';
import { assertScale, MeterReadingSchema, readingSchema } from './schema.ts';
import type { MeterValueReadingType } from './schema.ts';
import { encodeValue, value as exact } from './value.ts';
import * as legacyAttributes from './attributes.ts';
import type {
	AttributeDeclarationType,
	AttributeSchemaType,
	AttributeValueType,
	MeterCatalog,
	MeterDefinition,
	MeterInputValueType,
	MeterOptions,
	MeterRecordOptions,
	MeterSelection,
} from './types.ts';

/** Define one immutable meter contract without starting a measurement sink. */
export function define<const Uses extends AttributeUses>(
	input: MeterOptions & { readonly attributes: Uses },
): MeterDefinition<Uses>;
/** Define a meter using the default numeric and scalar attribute contract. */
export function define(input: MeterOptions): MeterDefinition;
/** Use the declared value kind and attribute rules to construct one reusable meter. */
export function define(input: MeterOptions): MeterDefinition {
	const { attributes: options, ...definition } = input;
	const uses = declared.uses(options) ? declarations(options) : undefined;
	const legacy = declared.uses(options) ? undefined : options;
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
	if (legacy !== undefined) legacyAttributes.assertSchema(legacy);
	const effect = effects.define({
		id: `meter:${input.id}`,
		description: input.description === undefined ? `Records ${input.id}.` : `Records ${input.description}`,
		value: uses === undefined ? readingSchema(kind, input.scale) : declared.shape(readingSchema(kind, input.scale)),
	});
	return Object.freeze({
		kind: 'meter',
		...definition,
		value: kind,
		...(legacy === undefined ? {} : { attributes: freezeSchema(legacy) }),
		...(uses === undefined ? {} : { attributeUses: uses }),
		effect,
	});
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
	const reading = await build(ctx, definition, value, options);
	const occurrence = await effects.emit(ctx, definition.effect, reading, { key: options.key });
	warn(ctx, definition, occurrence);
	return occurrence;
}

/** Build one wire reading with checked attributes. Text values mark the reading as revision 2. */
async function build(
	ctx: EffectContext,
	definition: MeterDefinition,
	input: MeterInputValueType,
	options: MeterRecordOptions,
) {
	const wire = encodeValue(definition, input);
	const now = ctx.clock.now();
	const metadata = await prepareReading(ctx, definition, options.attributes, now.epochMilliseconds);
	return {
		value: wire,
		at: now.toString(),
		...metadata,
		...(options.measurement === undefined ? {} : { measurement: options.measurement }),
		...(typeof wire === 'string' ? { revision: 2 as const } : {}),
	};
}

/** Snapshot schema-backed metadata before delivery. Older meters keep their scalar storage contract. */
async function prepareReading(
	ctx: EffectContext,
	definition: MeterDefinition,
	input: MeterRecordOptions['attributes'],
	now: number,
) {
	if (definition.attributeUses !== undefined) {
		const prepared = await prepare(definition.attributeUses, input);
		return {
			...(input === undefined ? {} : { attributes: prepared.raw }),
			...(prepared.issues.length ? { attributeIssues: prepared.issues } : {}),
		};
	}
	const scalar = input as Readonly<Record<string, AttributeValueType>> | undefined;
	const issues = legacyAttributes.check(ctx, definition, scalar, now);
	return {
		...(scalar === undefined ? {} : { attributes: { ...scalar } }),
		...(issues === undefined ? {} : { issues }),
	};
}

/** Read the usable metadata on a saved observation. This does not re-encode its original values. */
export function attributes<const Uses extends AttributeUses>(
	definition: MeterDefinition<Uses>,
	raw?: unknown,
): Promise<PreparedAttributes<Uses>> {
	return read(definition.attributeUses ?? [] as unknown as Uses, raw);
}

/** Deliver observability only after the recipient accepted this observation. */
function warn(ctx: EffectContext, definition: MeterDefinition, occurrence: EffectOccurrence): void {
	if (definition.attributeUses === undefined) return;
	const reading = occurrence.value as { readonly attributeIssues?: readonly AttributeIssue[] };
	declared.warn(ctx, definition.id, occurrence.key, reading.attributeIssues);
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
			await build(ctx, definition, reading.value, reading),
			{ key: reading.key },
		);
		bytes += encoder.encode(JSON.stringify(await effects.encode(occurrence))).byteLength;
		if (bytes > options.maximumBytes) throw new RangeError('Meter batch exceeds maximumBytes.');
		occurrences.push(occurrence);
	}
	const accepted: EffectOccurrence[] = [];
	for (const [index, occurrence] of occurrences.entries()) {
		try {
			const delivered = await effects.emit(ctx, occurrence);
			accepted.push(delivered);
			warn(ctx, definition, delivered);
		} catch (error) {
			return Object.freeze({ status: 'partial', accepted: Object.freeze(accepted), rejectedIndex: index, error });
		}
	}
	return Object.freeze({ status: 'accepted', accepted: Object.freeze(accepted) });
}

/** Copy and freeze declared attributes so later caller changes cannot alter the definition. */
function freezeSchema(input: AttributeSchemaType): AttributeSchemaType {
	const output: Record<string, AttributeDeclarationType> = {};
	for (const [name, declaration] of Object.entries(input)) {
		output[name] = Object.freeze({
			...declaration,
			...(declaration.deprecated === undefined ? {} : { deprecated: Object.freeze({ ...declaration.deprecated }) }),
		});
	}
	return Object.freeze(output);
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
	AttributeDeclarationType,
	AttributeSchemaType,
	AttributeValueType,
	MeterAggregationType,
	MeterCatalog,
	MeterDefinition,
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
export { encodeValue, value } from './value.ts';
export { group as groupAttributes, read as readAttributes } from './attributes.ts';

/**
 * Read an occurrence for reporting. The definition owns numeric conversion. Missing or invalid
 * dimensions stay visible so the caller can retain the quantity in an unattributed group.
 */
export function observation(definition: MeterDefinition, occurrence: EffectOccurrence): Readonly<{
	key: string;
	id: string;
	unit: string | undefined;
	value: number | bigint | string;
	at: string;
	revision: number;
	measurement: MeterValueReadingType['measurement'];
	issues: MeterValueReadingType['issues'];
	groups: Readonly<Record<string, AttributeValueType>>;
}> {
	if (occurrence.definition !== definition.effect) throw new TypeError('Reading belongs to a different meter.');
	const reading = occurrence.value as MeterValueReadingType;
	return Object.freeze({
		key: occurrence.key,
		id: definition.id,
		unit: definition.unit,
		value: exact(definition, reading),
		at: reading.at,
		revision: reading.revision ?? 1,
		measurement: reading.measurement,
		issues: reading.issues,
		groups: Object.freeze(legacyAttributes.group(definition, reading.attributes, reading.issues)),
	});
}
