import type { AttributeUses } from '../../attribute/types.ts';
import type {
	Catalog,
	CatalogEntryIdentity,
	CatalogSelection,
	DefinitionInput as CatalogDefinitionInput,
} from '@okikio/collection/catalog';
import type { EffectDefinition } from '@okikio/capability/effect';
import type { MeterValueKindType, MeterValueReadingType } from './schema.ts';

/** Options accepted by `meters.define()`. */
export interface MeterOptions {
	/** Stable measurement identity used by effect definitions and downstream metric consumers. */
	readonly id: string;
	/** Human-readable meter purpose used by documentation and diagnostics. */
	readonly description?: string;
	/** Unit represented by one recorded measurement value. */
	readonly unit?: string;
	/** Network counters cover the namespace, even for process-scoped CPU counters. */
	readonly networkScope?: 'namespace';
	/** Suggested aggregation meaning for downstream metric consumers. */
	readonly aggregation?: MeterAggregationType;
	/**
	 * How values stay exact. Omit it to keep `number`, the kind of every meter defined before value kinds existed.
	 * Use `integer` for counts such as bytes or nanoseconds, and `decimal` for amounts such as credits.
	 */
	readonly value?: MeterValueKindType;
	/** Largest count of fraction digits of a `decimal` meter, from 0 to 38. Required for `decimal` only. */
	readonly scale?: number;
	/** Declared reading attributes. Omit it to keep a free record of scalar attributes. */
	readonly attributes?: AttributeSchemaType | AttributeUses;
}

/** Scalar value of one reading attribute. */
export type AttributeValueType = string | number | boolean;

/** Declaration of one reading attribute. */
export interface AttributeDeclarationType {
	/** Value type. `integer` means a safe integer number. */
	readonly type: 'string' | 'integer' | 'boolean';
	/** Report a missing value on the retained reading. */
	readonly required?: boolean;
	/**
	 * `low` (default): a rollup may group by it, and it keeps at most `limit` distinct values per meter per hour.
	 * `high`: an identity such as an operation id. It stays on the raw reading and never becomes a rollup group.
	 */
	readonly cardinality?: 'low' | 'high';
	/** Distinct values per hour of a `low` attribute. Group excess values as `other` on read. @default 64 */
	readonly limit?: number;
	/** Still read, but replaced: `use` names the attribute that takes its value on read. */
	readonly deprecated?: { readonly since: string; readonly use?: string };
}

/** Attribute declarations of one meter, by attribute name. */
export type AttributeSchemaType = Readonly<Record<string, AttributeDeclarationType>>;

/** Common aggregation names. Other text stays allowed, so old definitions keep their meaning. */
export type MeterAggregationType = 'sum' | 'max' | 'min' | 'last' | 'histogram' | (string & Record<never, never>);

/** Immutable meter contract and its declared effect definition. */
export interface MeterDefinition<Uses extends AttributeUses = AttributeUses> extends CatalogEntryIdentity {
	/** Stable discriminant for this meter value. */
	readonly kind: 'meter';
	/** Human-readable meter purpose used by documentation and diagnostics. */
	readonly description?: string;
	/** Unit represented by each fact recorded for this meter. */
	readonly unit?: string;
	/** Network counters cover the namespace, even for process-scoped CPU counters. */
	readonly networkScope?: 'namespace';
	/** Suggested downstream aggregation meaning retained as static metadata. */
	readonly aggregation?: MeterAggregationType;
	/** How values stay exact; `number` when the options declared no kind. */
	readonly value: MeterValueKindType;
	/** Largest count of fraction digits; present only for a `decimal` meter. */
	readonly scale?: number;
	/** Declared reading attributes, when the meter declares them. */
	readonly attributes?: AttributeSchemaType;
	/** Reusable schema-backed attributes chosen by this meter. */
	readonly attributeUses?: Uses;
	/** Effect declared for runtimes that record one measurement. */
	readonly effect: EffectDefinition;
}

/** Input accepted by `meters.record()`. */
export interface MeterRecordOptions {
	/** Caller-stable key used for deterministic identity or keyed coordination. */
	readonly key: string;
	/** Original measurement interval, independent of the recording clock. */
	readonly measurement?: MeterValueReadingType['measurement'];
	/** Additional bounded dimensions attached to the recorded meter fact. */
	readonly attributes?: Readonly<Record<string, unknown>>;
}

/** Named meter catalog. */
export type MeterCatalog<Entries extends Readonly<Record<PropertyKey, MeterDefinition>>> = Catalog<
	Entries[keyof Entries],
	Entries
>;

/** Key-preserving meter catalog selection. */
export type MeterSelection<
	Entry extends MeterDefinition,
	Entries extends Readonly<Record<PropertyKey, Entry>>,
> = CatalogSelection<Entry, Entries>;

/** Recursive input accepted where meter definitions are declared. */
export type MeterDefinitions = CatalogDefinitionInput<MeterDefinition>;

/** Value accepted by `record()`: a number, an exact bigint, or base-10 text. */
export type MeterInputValueType = number | bigint | string;

/** Value returned by `value()`: a bigint for `integer`, text for `decimal`, a number for `number`. */
export type MeterOutputValueType<Kind extends MeterValueKindType = MeterValueKindType> = Kind extends 'integer' ? bigint
	: Kind extends 'decimal' ? string
	: number;

export type { MeterReadingType, MeterValueKindType, MeterValueReadingType, MeterValueType } from './schema.ts';
export type { DefinitionInput } from '@okikio/collection/catalog/types';
export type { CatalogEntryIdentity } from '@okikio/collection/catalog/types';
export type { Catalog } from '@okikio/collection/catalog/types';
export type { CatalogSelection } from '@okikio/collection/catalog/types';
export type { ObjectReader } from '@okikio/schema/types';
export type { JsonReader } from '@okikio/schema';
export type { Output } from '@okikio/schema/types';
