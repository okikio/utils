/**
 * Mark a field as deprecated: still read, no longer written.
 *
 * A field is removed in two releases. First it is deprecated: readers accept it, and writers stop sending it. After
 * every reader runs a release that does not need it, the field can go. `use` names the field that replaces it, so a
 * versioned reader can copy the old value to the new name.
 *
 * @module
 */
import { hasIdentity, jsonSchema } from '../validation.ts';
import type { JsonReader, Reader } from '../validation.ts';
import type { Input, Output } from '../types.ts';
import { build, child, omissions } from '../reader.ts';

/** Deprecation of one field. */
export interface DeprecationType {
	/** Release that deprecated the field. */
	readonly since: string;
	/** Field that replaces this one. A versioned reader copies the value to it when it is absent. */
	readonly use?: string;
	/** Keep writing the field, for one release of a rename. @default false */
	readonly write?: boolean;
}

const deprecations = new WeakMap<object, DeprecationType>();

/**
 * Return a new reader that reads like `definition` and carries a deprecation.
 *
 * The JSON Schema projection adds `deprecated: true`. A versioned contract's `encode()` omits the field unless
 * `write` is true.
 */
export function deprecated<Definition extends Reader<unknown>>(
	definition: Definition,
	info: DeprecationType,
): JsonReader<Output<Definition>, Input<Definition>> {
	if (typeof info?.since !== 'string' || info.since.length === 0) {
		throw new TypeError('A deprecation needs a non-empty since release.');
	}
	if (info.use !== undefined && (typeof info.use !== 'string' || info.use.length === 0)) {
		throw new TypeError('A deprecation use must name a field.');
	}
	const reader = build<Input<Definition>, Output<Definition>>(
		(value, budget) => child(definition, value, budget),
		hasIdentity(definition),
		(io, options) => ({ ...jsonSchema(definition, io, options), deprecated: true }),
		omissions.get(definition),
	);
	const omission = omissions.get(definition);
	if (omission !== undefined) omissions.set(reader, omission);
	deprecations.set(reader, Object.freeze({ ...info }));
	return reader;
}

/** Return the deprecation of a reader, or undefined when it is not deprecated. */
export function deprecation(definition: Reader<unknown>): DeprecationType | undefined {
	return deprecations.get(definition);
}
