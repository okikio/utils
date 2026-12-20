/** Preserve a field projection's direction and JSON Schema resource scope when embedding its document. @module */
import * as schema from '@okikio/schema';
import type { QueryField } from '../types.ts';

/** Preserve the field and direction when a converter cannot describe its value. */
export function fieldProjection(
	field: QueryField,
	name: string,
	direction: 'input' | 'output',
	target: 'draft-07' | 'draft-2020-12',
): unknown {
	try {
		const document = (direction === 'input' ? field.jsonSchema : field.outputJsonSchema) ??
			schema.jsonSchema(field.schema, direction, { target });
		schemaResources(document);
		return document;
	} catch (cause) {
		const guidance = direction === 'input'
			? ' Provide inline jsonSchema metadata for wireSchema() so each HTTP parameter can be documented independently.'
			: '';
		throw new TypeError(
			`Query field ${JSON.stringify(name)} has no usable ${direction} JSON Schema projection.${guidance}`,
			{
				cause,
			},
		);
	}
}

/**
 * Collect resource identities while checking whether their scope survives
 * embedding. Walk schema-valued keywords only, leaving literal data containing
 * "$id" or "$ref" alone. Relative identifiers resolve against the nearest
 * absolute resource; unresolved relative references fail without rewriting.
 */
export function schemaResources(value: unknown): Readonly<{ identifiers: readonly string[]; linked: boolean }> {
	const identifiers: string[] = [];
	let linked = false;
	/**
	 * Carry the nearest resource URI into nested schema documents.
	 * A nested $id changes the base for its descendants, but not for sibling documents.
	 */
	function visit(value: unknown, resource?: string): void {
		if (typeof value !== 'object' || value === null || Array.isArray(value)) return;
		const document = value as Record<string, unknown>;
		if (typeof document.$id === 'string') {
			linked = true;
			try {
				resource = new URL(document.$id, resource).href.replace(/#$/u, '');
			} catch (cause) {
				throw new TypeError('Relative JSON Schema resource identifiers need an absolute parent $id.', { cause });
			}
			identifiers.push(resource);
		}
		for (const key of ['$anchor', '$dynamicAnchor']) {
			if (typeof document[key] === 'string') {
				linked = true;
				identifiers.push(`${resource ?? ''}#${document[key]}`);
			}
		}
		for (const key of ['$ref', '$dynamicRef', '$recursiveRef']) {
			if (typeof document[key] !== 'string') continue;
			linked = true;
			if (resource === undefined && !absolute(document[key])) {
				throw new TypeError(
					'Relative JSON Schema references need an absolute $id before this field document can be embedded.',
				);
			}
		}
		linked ||= document.$recursiveAnchor === true;
		for (
			const key of [
				'not',
				'if',
				'then',
				'else',
				'contains',
				'additionalProperties',
				'additionalItems',
				'unevaluatedProperties',
				'unevaluatedItems',
				'propertyNames',
			]
		) visit(document[key], resource);
		for (const key of ['allOf', 'anyOf', 'oneOf', 'prefixItems', 'items']) {
			const children = document[key];
			for (const child of Array.isArray(children) ? children : [children]) visit(child, resource);
		}
		for (const key of ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies']) {
			const children = document[key];
			if (typeof children === 'object' && children !== null) {
				for (const child of Object.values(children)) visit(child, resource);
			}
		}
	}
	visit(value);
	return { identifiers, linked };
}

/** URL parsing checks identifier syntax only and performs no network access. */
function absolute(value: string): boolean {
	try {
		new URL(value);
		return true;
	} catch {
		return false;
	}
}
