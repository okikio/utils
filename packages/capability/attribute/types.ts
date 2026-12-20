import type { CatalogEntryIdentity } from '@okikio/collection/catalog';
import type * as codec from '@okikio/schema/codec';

/** One reusable meaning and value contract, independent of collection and grouping policy. */
export interface AttributeDefinition<Id extends string = string, Value extends codec.Contract = codec.Contract>
	extends CatalogEntryIdentity {
	/** Selects an attribute when definitions share a catalog. */
	readonly kind: 'attribute';
	/** Literal property name. A dot is part of the name, not a nested path. */
	readonly id: Id;
	/** Meaning shared by the meters, events and other consumers that use this value. */
	readonly description?: string;
	/** Native identity schema or explicit codec; encoding must produce bounded JSON. */
	readonly value: Value;
}

/** Requiredness and historical naming are selected by each consumer. */
export interface AttributeUse<
	Definition extends AttributeDefinition = AttributeDefinition,
	Required extends boolean = boolean,
> {
	/** Exact reusable definition. A use does not create a registry or runtime state. */
	readonly definition: Definition;
	/** Report an absent value as incomplete. A meter still retains the observation. @default false */
	readonly required: Required;
	/** Resolve an old name in a consumer's checked projection; the raw observation keeps its supplied keys. */
	readonly deprecated?: Readonly<{
		/** Authored version or date when this name was superseded. */
		since: string;
		/** Another declared name. An explicitly supplied replacement always wins. */
		use?: string;
	}>;
}

/** Ordered declarations for one consumer. Duplicate names are rejected. */
export type AttributeUses = readonly AttributeUse[];

/** Producers supply application values to codecs and ordinary inputs to identity schemas. */
export type AttributeInput<Value extends codec.Contract> = Value extends codec.Codec
	? import('@okikio/schema/codec').EncodeInput<Value>
	: codec.ContractInput<Value>;

/** Suggested producer values. Every key may be absent; requiredness becomes a retained diagnostic at runtime. */
export type AttributeValues<Uses extends AttributeUses> =
	& {
		readonly [Use in Uses[number] as Use['definition']['id']]?: AttributeInput<
			Use['definition']['value']
		>;
	}
	& Readonly<Record<string, unknown>>;

/** Only successfully checked declared values appear here. Raw reading attributes have a separate JSON type. */
export type AttributeOutput<Uses extends AttributeUses> = {
	readonly [Use in Uses[number] as Use['definition']['id']]?: codec.ContractOutput<Use['definition']['value']>;
};

/** A supplied key that cannot fully describe the observation. */
export interface AttributeIssue {
	/** Machine-readable reason. */
	readonly code: 'missing-attribute' | 'invalid-attribute' | 'unknown-attribute' | 'conflicting-attribute';
	/** Literal property name following the attributes field. */
	readonly path: readonly ['attributes', string];
	/** Explanation suitable for display. */
	readonly message: string;
}
/** The recorded wire attributes and the values available to a typed consumer. */
export interface PreparedAttributes<Uses extends AttributeUses> {
	/** Own bounded JSON fields, including representable invalid and unknown values. */
	readonly raw: Readonly<Record<string, import('@okikio/collection/record/json').Value>>;
	/** Valid declared values, with absent and invalid fields omitted. */
	readonly values: AttributeOutput<Uses>;
	/** Reasons a consumer may need to set aside a field. */
	readonly issues: readonly AttributeIssue[];
}

export type { EncodeInput } from '@okikio/schema/codec/types';
