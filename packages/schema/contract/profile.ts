/**
 * Profiles: find the places of a schema that another language cannot run.
 *
 * The check projects both directions with contract markers and walks every subschema. It reports each `x-opaque`
 * marker and each direction that cannot be projected at all. It never runs a validator.
 *
 * @module
 */
import { jsonSchema } from '../validation.ts';
import type { StandardJSONSchemaV1, StandardTypedV1 } from '@standard-schema/spec';
import type { DirectionType, ProfileIssueType, RuleNameType } from './types.ts';
import type { OpaqueKind } from '../marks.ts';

/** The JSON Schema target and options that every contract projection uses. */
export const projection: Readonly<StandardJSONSchemaV1.Options> = Object.freeze({
	target: 'draft-2020-12',
	libraryOptions: Object.freeze({ contract: true }),
});

/** Keywords whose value is one subschema. */
const SINGLE = [
	'additionalProperties',
	'not',
	'if',
	'then',
	'else',
	'contains',
	'propertyNames',
	'unevaluatedProperties',
	'unevaluatedItems',
	'items',
] as const;
/** Keywords whose value is a list of subschemas. */
const LIST = ['anyOf', 'oneOf', 'allOf', 'prefixItems'] as const;
/** Keywords whose value is a record of subschemas. */
const RECORD = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'] as const;

/** Escape one JSON pointer segment. */
function escape(segment: string): string {
	return segment.replaceAll('~', '~0').replaceAll('/', '~1');
}

/** Visit every subschema of a document with its JSON pointer. */
export function walk(
	document: unknown,
	visit: (node: Readonly<Record<string, unknown>>, path: string) => void,
	path = '',
): void {
	if (typeof document !== 'object' || document === null || Array.isArray(document)) return;
	const node = document as Record<string, unknown>;
	visit(node, path);
	for (const key of SINGLE) {
		const value = node[key];
		if (Array.isArray(value)) value.forEach((entry, index) => walk(entry, visit, `${path}/${key}/${index}`));
		else walk(value, visit, `${path}/${key}`);
	}
	for (const key of LIST) {
		const value = node[key];
		if (Array.isArray(value)) value.forEach((entry, index) => walk(entry, visit, `${path}/${key}/${index}`));
	}
	for (const key of RECORD) {
		const value = node[key];
		if (typeof value !== 'object' || value === null) continue;
		for (const [name, entry] of Object.entries(value)) walk(entry, visit, `${path}/${key}/${escape(name)}`);
	}
}

/** Result of projecting both directions of one schema. */
export interface ScanType {
	/** Projected documents; a direction that cannot be projected is absent. */
	readonly directions: Partial<Record<DirectionType, Record<string, unknown>>>;
	/** Opaque places and unsupported directions. */
	readonly issues: readonly ProfileIssueType[];
	/** Rule names used anywhere, in first-seen order. */
	readonly rules: readonly RuleNameType[];
}

/**
 * Project both directions with contract markers and list opaque places and rules.
 *
 * @example
 * ```ts
 * import * as schema from '@okikio/schema';
 * import { scan } from '@okikio/schema/contract';
 * scan(schema.object({ at: schema.defaults(schema.string(), () => 'now') })).issues;
 * // [{ kind: 'closure-default', direction: 'input', path: '/properties/at' }]
 * ```
 */
export function scan(definition: StandardTypedV1): ScanType {
	const directions: Partial<Record<DirectionType, Record<string, unknown>>> = {};
	const issues: ProfileIssueType[] = [];
	const rules: RuleNameType[] = [];
	for (const direction of ['input', 'output'] as const) {
		let document: Record<string, unknown>;
		try {
			document = jsonSchema(definition, direction, projection);
		} catch {
			issues.push(Object.freeze({ kind: 'unsupported', direction, path: '' }));
			continue;
		}
		directions[direction] = document;
		walk(document, (node, path) => {
			const kind = node['x-opaque'];
			if (typeof kind === 'string') issues.push(Object.freeze({ kind: kind as OpaqueKind, direction, path }));
			const rule = (node['x-rule'] as { readonly name?: unknown } | undefined)?.name;
			if (typeof rule === 'string' && !rules.includes(rule as RuleNameType)) rules.push(rule as RuleNameType);
		});
	}
	return Object.freeze({ directions, issues: Object.freeze(issues), rules: Object.freeze(rules) });
}
