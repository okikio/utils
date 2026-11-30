/**
 * Project endpoint schemas into OpenAPI schema objects through the caller's projector, and walk the endpoint tree that `openapi()` documents.
 *
 * @module
 */
import { joinPath } from './path.ts';
import { freeze as freezeOpenApi } from '../openapi.ts';
import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@standard-schema/spec';
import { schemaOf } from './definition.ts';
import type { EndpointCompositionInput, EndpointEntry, EndpointGroup, EndpointInputSlot } from './types.ts';
import { type EndpointVisit, type OpenApiOptions, type OpenApiSchemaProjectionContext } from './document.ts';
import { documented } from './values.ts';
/**
 * Prefer an explicit request JSON Schema override; otherwise project its validator.
 *
 * @internal
 */
export async function projectSchema(
	slot: EndpointInputSlot,
	internal: boolean,
	options: OpenApiOptions,
): Promise<unknown> {
	const input = documented(slot);
	if (input?.jsonSchema !== undefined) return freezeOpenApi(input.jsonSchema);
	const schema = schemaOf(slot);
	return await projectBareSchema(schema, internal, options, 'request');
}
/** Project Standard JSON Schema in the correct wire direction, with explicit mapper precedence. */
export async function projectBareSchema(
	schema: StandardSchemaV1,
	internal: boolean,
	options: OpenApiOptions,
	purpose: OpenApiSchemaProjectionContext['purpose'],
): Promise<unknown> {
	const target = 'draft-2020-12' as const;
	const context: OpenApiSchemaProjectionContext = { purpose, specVersion: options.specVersion ?? '3.1.2', target };
	if (options.schemaProjectorMode === 'override') {
		const projected = await options.schemaProjector?.(schema, context);
		if (projected !== undefined) return freezeOpenApi(projected);
	}
	const standard = schema as StandardSchemaV1 & Partial<StandardJSONSchemaV1>;
	const converter = standard['~standard'].jsonSchema;
	if (converter !== undefined) {
		try {
			return freezeOpenApi(purpose === 'request' ? converter.input({ target }) : converter.output({ target }));
		} catch (error) {
			if (options.schemaProjector === undefined) {
				if (internal) return freezeOpenApi({});
				throw new TypeError('Public endpoint schema could not be projected through Standard JSON Schema.', {
					cause: error,
				});
			}
		}
	}
	const projected = await options.schemaProjector?.(schema, context);
	if (projected !== undefined) return freezeOpenApi(projected);
	if (internal) return freezeOpenApi({});
	throw new TypeError('Public endpoint schema has no Standard JSON Schema projection or configured projector.');
}
/**
 * Collect endpoint leaves with their effective group paths and metadata.
 * Selections retain only chosen members; they do not reapply the source group.
 *
 * @internal
 */
export function walk(input: EndpointCompositionInput): readonly EndpointVisit[] {
	const result: EndpointVisit[] = [];
	/** Carry path/policy ancestry only when entering a real group. */
	const visit = (
		value: EndpointCompositionInput,
		prefix: string,
		groups: readonly EndpointGroup[],
	): void => {
		for (const entry of flatten(value)) {
			if (entry.kind === 'endpoint') {
				result.push(Object.freeze({ endpoint: entry, path: joinPath(prefix, entry.path), groups }));
				continue;
			}
			if (entry.kind === 'endpoint-group-selection') {
				visit(entry.endpoints, prefix, groups);
				continue;
			}
			visit(entry.endpoints, joinPath(prefix, entry.path), Object.freeze([...groups, entry]));
		}
	};
	visit(input, '', Object.freeze([]));
	return Object.freeze(result);
}
/**
 * Flatten nested composition arrays in order, leaving definition objects intact.
 *
 * @internal
 */
function flatten(input: EndpointCompositionInput): readonly EndpointEntry[] {
	return Array.isArray(input)
		? Object.freeze(input.flatMap((entry) => flatten(entry)))
		: Object.freeze([input as EndpointEntry]);
}
