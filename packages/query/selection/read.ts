/** Read declared paths without confusing absence with an explicitly supplied value. @module */
import type { QueryFieldResult, SelectionSource } from './types.ts';

/** Validate and copy a short path while treating dotted string keys literally. @internal */
export function path(input: readonly (string | number)[]): readonly (string | number)[] {
	if (!Array.isArray(input) || input.length === 0 || input.length > 32) {
		throw new TypeError('A selection path requires one to 32 own-property segments.');
	}
	const result: (string | number)[] = [];
	for (let index = 0; index < input.length; index++) {
		const property = Object.getOwnPropertyDescriptor(input, String(index));
		if (
			property === undefined || !('value' in property) ||
			(typeof property.value !== 'string' && !(typeof property.value === 'number' &&
				Number.isSafeInteger(property.value) && property.value >= 0))
		) {
			throw new TypeError('A selection path requires string or nonnegative integer data segments.');
		}
		result.push(property.value);
	}
	return Object.freeze(result);
}

/** Presence lookup never traverses a prototype or evaluates an ordinary accessor. @internal */
export function read(input: unknown, segments: readonly (string | number)[]): QueryFieldResult {
	let value = input;
	for (const segment of segments) {
		if (typeof value !== 'object' || value === null) return { status: 'missing' };
		const descriptor = Object.getOwnPropertyDescriptor(value, segment);
		if (descriptor === undefined) return { status: 'missing' };
		if (!('value' in descriptor)) return { status: 'invalid' };
		value = descriptor.value;
	}
	return { status: 'present', value };
}

/**
 * Read one declared field without running its validator. Present null and
 * undefined stay present; a getter is invalid. Values are borrowed until a
 * caller snapshots or validates them. Proxy inspection traps can still run.
 */
export function get(definition: SelectionSource, input: unknown, field: string): QueryFieldResult {
	if (!Object.hasOwn(definition.fields, field)) throw new TypeError('The selection field is not declared.');
	return read(input, definition.fields[field]!.path ?? [field]);
}
