/**
 * Small checks and JSON helpers that the OpenAPI projection shares: documented definitions, internal operations, unique lists and plain records.
 *
 * @module
 */
import * as catalog from '@okikio/collection/catalog';
import type { EndpointDefinition, EndpointGroup, EndpointInputSlot, EndpointOperation } from './types.ts';
/**
 * Expand a catalog composition, or return no definitions for an absent contribution.
 *
 * @internal
 */
export function definitionValues<Entry extends { readonly id: string; readonly kind: string }>(
	input: unknown,
): readonly Entry[] {
	if (input === undefined) return Object.freeze([]);
	return catalog.values(input as Parameters<typeof catalog.values<Entry>>[0]);
}
/**
 * Treat an operation as internal when it or any enclosing endpoint/group says so.
 *
 * @internal
 */
export function isInternal(
	groups: readonly EndpointGroup[],
	endpoint: EndpointDefinition,
	operation: EndpointOperation,
): boolean {
	return groups.some((group) => group.internal === true) ||
		endpoint.internal === true ||
		operation.internal === true;
}
/**
 * Read explicit endpoint.input() metadata when a slot wraps a schema.
 * A bare validator supplies no transport examples or media-type overrides.
 *
 * @internal
 */
export function documented(slot: EndpointInputSlot) {
	const hasMetadata = typeof slot === 'object' && slot !== null &&
		(slot as { kind?: unknown }).kind === 'endpoint-input';
	return hasMetadata ? slot as Extract<EndpointInputSlot, { kind: 'endpoint-input' }> : undefined;
}
/**
 * Return non-array object candidates for JSON Schema property inspection.
 *
 * @internal
 */
export function asJsonObject(value: unknown): Readonly<Record<string, unknown>> | undefined {
	return isRecord(value) ? value : undefined;
}
/**
 * Recognize non-null object candidates, excluding arrays; this is not full data validation.
 *
 * @internal
 */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/**
 * Narrow a schema required-list element to a string.
 *
 * @internal
 */
export function isString(value: unknown): value is string {
	return typeof value === 'string';
}
/**
 * Remove repeated string values while preserving their first occurrence.
 *
 * @internal
 */
export function uniqueStrings(values: readonly string[]): readonly string[] {
	return Object.freeze([...new Set(values)]);
}
/**
 * Deduplicate exact definition objects and reject different objects claiming one ID.
 *
 * @internal
 */
export function uniqueDefinitions<Entry extends { readonly id: string }>(values: readonly Entry[]): readonly Entry[] {
	const result: Entry[] = [];
	const owners = new Map<string, Entry>();
	const seen = new Set<Entry>();
	for (const value of values) {
		const owner = owners.get(value.id);
		if (owner && owner !== value) {
			throw new TypeError(`Definition ID ${JSON.stringify(value.id)} belongs to different objects.`);
		}
		owners.set(value.id, value);
		if (!seen.has(value)) {
			seen.add(value);
			result.push(value);
		}
	}
	return Object.freeze(result);
}
