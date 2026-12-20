/** Executable shapes for self-contained meter records and compact archives. @module */
import * as schema from '@okikio/schema';
import type { AttributeIssue } from '../../../attribute/types.ts';
import type { JsonValue } from '@okikio/schema';
import * as wire from '@okikio/schema/wire';
import * as contract from '@okikio/schema/contract';
import { attributeIssuesSchema, attributesSchema } from '../declared.ts';

/** All four directions are retained when a portable codec describes a conversion. */
const DirectionsSchema: schema.JsonReader<DirectionsType> = wire.object({
	decodeInput: schema.json(),
	decoded: schema.json(),
	encodeInput: schema.optional(schema.json()),
	encoded: schema.optional(schema.json()),
});
/** One declaration explains the raw shape and the checked application representation. */
export const AttributeSchema: schema.JsonReader<AttributeType> = wire.object({
	/** Original wire shape, suitable for displaying the expected value beside a problem. */
	value: schema.json(),
	/** Whether absence was classified as incomplete when the reading was admitted. */
	required: schema.boolean(),
	/** Human meaning retained from the reusable attribute. */
	description: schema.optional(schema.string()),
	/** Projected input/output shapes, including named portable rules and constant defaults. */
	directions: DirectionsSchema,
	/** Historical naming affects the checked view, while original keys stay on the record. */
	deprecated: schema.optional(
		wire.object({ since: schema.string({ minLength: 1 }), use: schema.optional(schema.string({ minLength: 1 })) }),
	),
});
/** A definition is data. Reading it never evaluates a current application validator. */
export const DefinitionSchema: schema.JsonReader<DefinitionType> = wire.object({
	/** Version of the descriptor shape and the processing policy described below. */
	format: schema.literal('okikio.meter.definition/2'),
	/** Meter name; several revisions may share this name while their digests differ. */
	id: schema.string({ minLength: 1, maxLength: 256 }),
	description: schema.optional(schema.string()),
	unit: schema.optional(schema.string()),
	/** Calculation intent only; the archive does not calculate aggregates. */
	aggregation: schema.optional(schema.json()),
	/** Directions of the base reading schema. Reusable attributes use the saved processing and attribute definitions. */
	reading: DirectionsSchema,
	/** Numeric interpretation, including decimal scale when applicable. */
	measurement: wire.object({
		kind: schema.oneOf(['number', 'integer', 'decimal']),
		scale: schema.optional(schema.number({ integer: true, minimum: 0, maximum: 38 })),
	}),
	/** Literal attribute keys map to their saved expectation and completeness policy. */
	attributes: schema.record(schema.string({ minLength: 1, maxLength: 256 }), AttributeSchema),
	/** Versioned rules and size budgets used when the producer admitted this reading. */
	processing: schema.json(),
});
/** Saved metadata binds a portable definition to its deterministic SHA-256 digest. */
export const EntrySchema: schema.JsonReader<EntryType> = wire.object({
	digest: schema.string({ pattern: /^sha256:[0-9a-f]{64}$/u }),
	descriptor: DefinitionSchema,
});
/** Stored readings keep their exact JSON value and original semantic diagnostics. */
const ReadingSchema: schema.JsonReader<ReadingType> = wire.object({
	value: schema.json(),
	at: contract.instant(),
	attributes: attributesSchema,
	attributeIssues: attributeIssuesSchema,
	/** Numeric readers preserve future fields; selected admission already checked its required revision. */
	revision: schema.optional(schema.json()),
});
/** Fields inherited from the ordinary effect envelope. Unknown future fields remain readable. */
const envelope = {
	id: schema.string({ minLength: 1, maxLength: 256 }),
	key: schema.string({ minLength: 1, maxLength: 512 }),
	value: ReadingSchema,
};
/** The ordinary envelope is copied independently of its shared definition during batch encoding. */
export const EnvelopeSchema: schema.JsonReader<EnvelopeType> = wire.object(envelope);
/** The expanded form can be interpreted as a single independently saved object. */
export const RecordSchema: schema.JsonReader<RecordType> = wire.object({
	format: schema.literal('okikio.meter.record/2'),
	definition: EntrySchema,
	...envelope,
});
/** Compact rows index a definition contained in the same archive; no external registry is required. */
export const ArchiveSchema: schema.JsonReader<ArchiveType> = wire.object({
	format: schema.literal('okikio.meter.archive/2'),
	definitions: schema.array(EntrySchema),
	records: schema.array(
		wire.object({ definition: schema.optional(schema.number({ integer: true, minimum: 0 })), ...envelope }),
	),
});

/** Schemas retained with a definition for the wire and application forms of its input. */
export interface DirectionsType {
	/** Schema used to read original wire input. */
	readonly decodeInput: JsonValue;
	/** Schema of the checked value made available after reading it. */
	readonly decoded: JsonValue;
	/** Schema of the application input where writing has a separate rule. */
	readonly encodeInput?: JsonValue;
	/** Schema of the written value where a separate encoding direction is defined. */
	readonly encoded?: JsonValue;
}

/** Expected attribute shape, conversion directions, and original completeness policy. */
export interface AttributeType {
	/** Expected shape for the stored value. */
	readonly value: JsonValue;
	/** Schema projections for conversion between the wire and application forms. */
	readonly directions: DirectionsType;
	/** Whether absence was classified as incomplete. */
	readonly required: boolean;
	/** Meaning retained alongside the producer's declared name. */
	readonly description?: string;
	/** Name change captured with the original declaration. */
	readonly deprecated?: Readonly<{ since: string; use?: string }>;
}

/** Observation definition captured without depending on later application code. */
export interface DefinitionType {
	/** Version of the definition and processing envelope. */
	readonly format: 'okikio.meter.definition/2';
	/** Meter identity chosen by the application. */
	readonly id: string;
	/** Product meaning of the measurement. */
	readonly description?: string;
	/** Unit assigned by the meter. */
	readonly unit?: string;
	/** Purpose of a future calculation. */
	readonly aggregation?: JsonValue;
	/** Schema directions of the underlying reading. See processing for reusable metadata rules. */
	readonly reading: DirectionsType;
	/** Numeric representation and applicable decimal scale. */
	readonly measurement: Readonly<{ kind: 'number' | 'integer' | 'decimal'; scale?: number }>;
	/** Policy and expected values for named metadata. */
	readonly attributes: Readonly<Partial<Record<string, AttributeType>>>;
	/** Recording-time metadata rules and constraints. */
	readonly processing: JsonValue;
}

/** A saved description with an identity calculated from the canonical descriptor. */
export interface EntryType {
	/** Content digest checked when opening a stored record or batch. */
	readonly digest: string;
	/** Original measurement and metadata policy. */
	readonly descriptor: DefinitionType;
}

/** Saved effect value, including future JSON fields from the same envelope revision. */
export interface ReadingType extends Readonly<Record<string, unknown>> {
	/** Measured value in the original encoded form. */
	readonly value: JsonValue;
	/** Observation time, including the original fractional precision and offset. */
	readonly at: string;
	/** Supplied metadata keys and values retained at capture time. */
	readonly attributes?: Readonly<Record<string, JsonValue>>;
	/** Incomplete or unusable metadata reported by the writer. */
	readonly attributeIssues?: readonly AttributeIssue[];
	/** Existing reading contract revision, if the producer made it explicit. */
	readonly revision?: JsonValue;
}

/** Stable identity and payload of a saved meter occurrence. */
export interface EnvelopeType {
	/** Identity of the originating meter effect. */
	readonly id: string;
	/** Stable occurrence identity chosen by the producer. */
	readonly key: string;
	/** Measurement and associated metadata. */
	readonly value: ReadingType;
}

/** A complete standalone observation. */
export interface RecordType extends EnvelopeType {
	/** Version of the standalone observation format. */
	readonly format: 'okikio.meter.record/2';
	/** Descriptor needed to interpret this reading independently. */
	readonly definition: EntryType;
}

/** One compact observation referencing a descriptor in the same archive. */
export interface ArchiveRow extends EnvelopeType {
	/** Zero-based index in the archive definitions. Omission refers to the first definition. */
	readonly definition?: number;
}

/** One independently persisted batch. */
export interface ArchiveType {
	/** Version of the compact batch format. */
	readonly format: 'okikio.meter.archive/2';
	/** Definitions shared by the records in this object. */
	readonly definitions: readonly EntryType[];
	/** Observations in the original supplied order. */
	readonly records: readonly ArchiveRow[];
}
