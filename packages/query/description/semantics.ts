/** Conservative field-shape requirements derived from the existing schema projection. @module */
import * as schema from '@okikio/schema';
import type { QueryFields } from '../fields.ts';
import type { QueryFilters } from '../filters.ts';

/**
 * A provider must support structured values when a filtered field can emit them.
 * An opaque or referenced schema is conservatively treated as structured; the
 * validator remains the authority for admission. No value schema is redeclared.
 * @internal
 */
export function structuredValues(fields: QueryFields, filters: QueryFilters<QueryFields>): boolean {
	return Object.entries(filters).some(([name, operators]) => {
		if (!(operators ?? []).some((operator) => operator.value !== 'none')) return false;
		const field = fields[name]!;
		try {
			return structured(field.outputJsonSchema ?? schema.jsonSchema(field.schema, 'output'), 0);
		} catch {
			return true;
		}
	});
}

/** Only a known scalar restriction can discharge a provider's structured-value requirement. */
function structured(input: unknown, depth: number): boolean {
	if (input === false) return false;
	if (input === true || typeof input !== 'object' || input === null || depth > 32) return true;
	const value = input as Record<string, unknown>;
	if ('$ref' in value || '$dynamicRef' in value) return true;
	if (Object.hasOwn(value, 'const')) return typeof value.const === 'object' && value.const !== null;
	if (Array.isArray(value.enum)) return value.enum.some((entry) => typeof entry === 'object' && entry !== null);
	if (typeof value.type === 'string') return value.type === 'array' || value.type === 'object';
	if (Array.isArray(value.type)) return value.type.includes('array') || value.type.includes('object');
	if (Array.isArray(value.allOf) && value.allOf.some((entry) => !structured(entry, depth + 1))) return false;
	for (const key of ['anyOf', 'oneOf']) {
		if (Array.isArray(value[key])) return value[key].some((entry) => structured(entry, depth + 1));
	}
	return true;
}
