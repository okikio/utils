import type { StandardSchemaV1 } from '@standard-schema/spec';
import { blank } from './value.ts';
import type { GenericSchema, GenericSchemaAsync } from 'valibot';
import { getDescription, getExamples, getMetadata as getValibotMetadata, getTitle } from 'valibot';

import { compose as composeStandard, define as environmentStandard, defineField, requirement } from './definition.ts';
import { EnvironmentError } from './error.ts';
import * as field from './field.ts';
import { group, optional } from './group.ts';
import { example, help, manifest, requirementReport } from './projection.ts';
import * as recordCore from '@okikio/collection/record';
import { ambient, isSource, merge, record, select } from './source.ts';
import type {
	EnvironmentDefinition,
	EnvironmentField,
	EnvironmentFieldKind,
	EnvironmentFieldMetadata,
	EnvironmentFieldMetadataInput,
	EnvironmentFields,
	EnvironmentIssue,
	EnvironmentManifest,
	EnvironmentManifestField,
	EnvironmentParseResult,
	EnvironmentRecord,
	EnvironmentRequirement,
	EnvironmentRequirementField,
	EnvironmentRequirementReason,
	EnvironmentRequirementReportField,
	EnvironmentSource,
	EnvironmentSourceInput,
	InferEnvironment,
	InferEnvironmentField,
	InferEnvironmentFields,
} from './types.ts';

/**
 * Valibot schema accepted by the environment adapter.
 *
 * The concrete Valibot contract is retained because this entrypoint reads
 * Valibot metadata. The Standard Schema intersection is the validation contract
 * shared with the environment core.
 */
export type ValibotEnvironmentSchema<Input = unknown, Output = Input> =
	| (GenericSchema<Input, Output> & StandardSchemaV1<Input, Output>)
	| (GenericSchemaAsync<Input, Output> & StandardSchemaV1<Input, Output>);

/** A Valibot schema or an explicitly classified environment field. */
export type ValibotEnvironmentFieldInput<Schema extends ValibotEnvironmentSchema = ValibotEnvironmentSchema> =
	| Schema
	| EnvironmentField<Schema>;

/** Named inputs accepted by `env.define()` in the Valibot entrypoint. */
export type ValibotEnvironmentFieldInputs = Readonly<Record<string, ValibotEnvironmentFieldInput>>;

/** Canonical fields inferred from Valibot authoring inputs. */
export type InferValibotEnvironmentFields<Inputs extends ValibotEnvironmentFieldInputs> = {
	readonly [Key in keyof Inputs]: Inputs[Key] extends EnvironmentField<infer Schema> ? EnvironmentField<Schema>
		: Inputs[Key] extends ValibotEnvironmentSchema ? EnvironmentField<Inputs[Key], 'variable'>
		: never;
};

const bareVariables = new WeakMap<object, EnvironmentField<ValibotEnvironmentSchema, 'variable'>>();

/**
 * Combine Valibot's public annotations; dedicated title, description, and
 * examples annotations override same-named custom metadata.
 *
 * @internal
 */
function getMetadata(schema: ValibotEnvironmentSchema): Readonly<Record<string, unknown>> {
	const custom = getValibotMetadata(schema);
	const examples = getExamples(schema);
	const title = getTitle(schema);
	const description = getDescription(schema);
	return {
		...custom,
		...(title ? { title } : {}),
		...(description ? { description } : {}),
		...(examples.length > 0 ? { examples } : {}),
	};
}

/**
 * Define a Valibot-backed environment while preserving each concrete schema.
 *
 * Bare schemas become ordinary variables. The adapter reads Valibot's public
 * `title`, `description`, `metadata`, and `examples` pipeline annotations.
 *
 * @example Pure Valibot metadata
 * ```ts
 * import * as env from '@okikio/env/valibot';
 * import * as v from 'valibot';
 *
 * const Port = v.pipe(
 *   v.string(),
 *   v.title('HTTP port'),
 *   v.description('Port used by the service listener.'),
 *   v.examples(['8787']),
 * );
 * const ServiceEnvironment = env.define({ PORT: Port });
 * ```
 *
 * @example Explicit secret classification
 * ```ts
 * const DatabaseUrl = v.pipe(v.string(), v.description('PostgreSQL connection string.'));
 * const ServiceEnvironment = env.define({ DATABASE_URL: env.secret(DatabaseUrl) });
 * ```
 */
export function define<const Inputs extends ValibotEnvironmentFieldInputs>(
	inputs: Inputs,
): EnvironmentDefinition<InferValibotEnvironmentFields<Inputs>> {
	recordCore.assert(inputs, 'valibot environment inputs');
	const fields = Object.fromEntries(
		Object.entries(inputs).map(([key, input]) => [key, field.normalize(input, key, bareVariables, getMetadata)]),
	) as InferValibotEnvironmentFields<Inputs>;
	return environmentStandard(fields);
}

/** Define an ordinary Valibot-backed deployment variable. */
export function variable<const Schema extends ValibotEnvironmentSchema>(
	schema: Schema,
	metadataOverride?: EnvironmentFieldMetadataInput,
): EnvironmentField<Schema, 'variable'> {
	return defineField(
		'variable',
		schema,
		field.metadata('variable', getMetadata(schema), metadataOverride),
	);
}

/** Define Valibot-backed secret material without projecting schema examples. */
export function secret<const Schema extends ValibotEnvironmentSchema>(
	schema: Schema,
	metadataOverride?: EnvironmentFieldMetadataInput,
): EnvironmentField<Schema, 'secret'> {
	return defineField(
		'secret',
		schema,
		field.metadata('secret', getMetadata(schema), metadataOverride),
	);
}

/** Compose Valibot-authored definitions through the shared canonical field protocol. */
export const compose: typeof composeStandard = composeStandard;

export {
	ambient,
	blank,
	EnvironmentError,
	example,
	group,
	help,
	isSource,
	manifest,
	merge,
	optional,
	record,
	requirement,
	requirementReport,
	select,
};
export type { ComposeEnvironmentFields } from './definition.ts';
export type {
	EnvironmentDefinition,
	EnvironmentField,
	EnvironmentFieldKind,
	EnvironmentFieldMetadata,
	EnvironmentFieldMetadataInput,
	EnvironmentFields,
	EnvironmentIssue,
	EnvironmentManifest,
	EnvironmentManifestField,
	EnvironmentParseResult,
	EnvironmentRecord,
	EnvironmentRequirement,
	EnvironmentRequirementField,
	EnvironmentRequirementReason,
	EnvironmentRequirementReportField,
	EnvironmentSource,
	EnvironmentSourceInput,
	InferEnvironment,
	InferEnvironmentField,
	InferEnvironmentFields,
};
