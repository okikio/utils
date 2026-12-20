/** Internal admission of immutable definitions and consumer declarations. @module */
import * as record from '@okikio/collection/record';
import * as codec from '@okikio/schema/codec';
import type { AttributeDefinition, AttributeUse, AttributeUses } from './types.ts';

/** Names are literal object keys, including dots and prototype-shaped spellings. */
export function assertName(value: unknown): asserts value is string {
	if (typeof value !== 'string' || value.length === 0 || value.length > 256) {
		throw new TypeError('An attribute name must contain 1 to 256 UTF-16 code units.');
	}
}

/** Inspect ordinary descriptors before reading definition fields. Validator callbacks remain author-owned. */
export function assertDefinition(value: unknown): asserts value is AttributeDefinition {
	record.assert(value, 'attribute definition');
	if (value.kind !== 'attribute' || !Object.isFrozen(value)) {
		throw new TypeError('Expected an immutable attribute definition. Use attribute.define().');
	}
	assertName(value.id);
	codec.output(value.value as codec.Contract);
}

/** Snapshot migration metadata without keeping a mutable caller-owned object. */
export function deprecation(value: NonNullable<AttributeUse['deprecated']>): NonNullable<AttributeUse['deprecated']> {
	record.assert(value, 'attribute deprecation');
	if (typeof value.since !== 'string' || value.since.length === 0) {
		throw new TypeError('An attribute deprecation requires a nonempty since value.');
	}
	if (value.use !== undefined) assertName(value.use);
	return Object.freeze({ since: value.since, ...(value.use === undefined ? {} : { use: value.use }) });
}

/** Snapshot dense declarations once per meter; no recording can change them. */
export function declarations<const Uses extends AttributeUses>(input: Uses): Uses {
	if (!Array.isArray(input) || input.length > 256 || Object.getOwnPropertySymbols(input).length > 0) {
		throw new TypeError('Attribute declarations must be an array with at most 256 entries.');
	}
	const descriptors = Object.getOwnPropertyDescriptors(input);
	if (Object.keys(descriptors).length !== input.length + 1) {
		throw new TypeError('Attribute declarations require dense own data elements.');
	}
	const output: AttributeUse[] = [];
	const names = new Set<string>();
	for (let index = 0; index < input.length; index++) {
		const descriptor = descriptors[String(index)];
		if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) {
			throw new TypeError('Attribute declarations require dense own data elements.');
		}
		const entry = descriptor.value as AttributeUse;
		record.assert(entry, 'attribute use');
		assertDefinition(entry.definition);
		if (typeof entry.required !== 'boolean') throw new TypeError('Attribute required must be a boolean.');
		if (names.has(entry.definition.id)) {
			throw new TypeError(`Duplicate attribute ${JSON.stringify(entry.definition.id)}.`);
		}
		names.add(entry.definition.id);
		output.push(Object.freeze({
			definition: entry.definition,
			required: entry.required,
			...(entry.deprecated === undefined ? {} : { deprecated: deprecation(entry.deprecated) }),
		}));
	}
	for (const entry of output) {
		const replacement = entry.deprecated?.use;
		if (replacement !== undefined && !names.has(replacement)) {
			throw new TypeError(`Attribute replacement ${JSON.stringify(replacement)} must be declared.`);
		}
	}
	return Object.freeze(output) as unknown as Uses;
}
