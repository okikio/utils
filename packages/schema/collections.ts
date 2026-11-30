/** Readers for arrays, tuples, unions and records. @module */
import type { StandardSchemaV1 } from '@standard-schema/spec';
import * as recordCore from '@okikio/collection/record';
import { hasIdentity, jsonSchema, reject, SchemaValidationError } from './validation.ts';
import type { JsonReader, Reader } from './validation.ts';
import type { Input, Output } from './types.ts';
import { append, build, child, full, length, omissions, property } from './reader.ts';

/** Validate a dense array and return a fresh plain array with numeric issue paths. */
export function array<Definition extends Reader<unknown>>(
	definition: Definition,
	options: Readonly<{ minLength?: number; maxLength?: number }> = {},
): JsonReader<Output<Definition>[], Input<Definition>[]> {
	recordCore.assert(options, 'array options');
	const { minLength, maxLength } = options;
	length(minLength, 'minLength');
	length(maxLength, 'maxLength');
	if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
		throw new RangeError('minLength exceeds maxLength.');
	}
	return build(
		(value, policy) => {
			if (!Array.isArray(value)) reject('Expected an array.');
			if (
				minLength !== undefined && value.length < minLength || maxLength !== undefined && value.length > maxLength
			) reject('Array length is outside the permitted range.');
			const output: Output<Definition>[] = [];
			const issues: StandardSchemaV1.Issue[] = [];
			for (let index = 0; index < value.length; index++) {
				if (full(issues, policy)) break;
				const descriptor = Object.getOwnPropertyDescriptor(value, index);
				if (descriptor === undefined || !('value' in descriptor)) {
					append(issues, [{ message: 'Expected an own array data element.', path: [index] }], policy);
				} else output.push(property(definition, descriptor.value, index, issues, policy) as Output<Definition>);
			}
			if (issues.length > 0) throw new SchemaValidationError(issues);
			return output;
		},
		hasIdentity(definition),
		(io, projectionOptions) => ({
			type: 'array',
			items: jsonSchema(definition, io, projectionOptions),
			...(minLength === undefined ? {} : { minItems: minLength }),
			...(maxLength === undefined ? {} : { maxItems: maxLength }),
		}),
	);
}

/** Validate an exact-length tuple, preserving each position's input and output. */
export function tuple<const Definitions extends readonly Reader<unknown>[]>(
	definitions: Definitions,
): JsonReader<
	{ -readonly [Key in keyof Definitions]: Output<Definitions[Key]> },
	{ -readonly [Key in keyof Definitions]: Input<Definitions[Key]> }
> {
	const owned = [...definitions];
	return build(
		(value, policy) => {
			if (!Array.isArray(value) || value.length !== owned.length) {
				reject(`Expected a tuple of length ${owned.length}.`);
			}
			const issues: StandardSchemaV1.Issue[] = [];
			const output = owned.map((definition, index) => {
				if (full(issues, policy)) return undefined;
				const descriptor = Object.getOwnPropertyDescriptor(value, index);
				if (descriptor === undefined || !('value' in descriptor)) {
					append(issues, [{ message: 'Expected an own tuple data element.', path: [index] }], policy);
					return undefined;
				}
				return property(definition, descriptor.value, index, issues, policy);
			});
			if (issues.length > 0) throw new SchemaValidationError(issues);
			return output as { -readonly [Key in keyof Definitions]: Output<Definitions[Key]> };
		},
		owned.every(hasIdentity),
		(io, options) => {
			// Both drafts require a nonempty positional schema list. An empty tuple
			// needs only the array type and a zero length limit.
			if (owned.length === 0) return { type: 'array', maxItems: 0 };
			const items = owned.map((definition) => jsonSchema(definition, io, options));
			return options.target === 'draft-07'
				? { type: 'array', items, additionalItems: false, minItems: owned.length, maxItems: owned.length }
				: { type: 'array', prefixItems: items, items: false, minItems: owned.length, maxItems: owned.length };
		},
	);
}

/** Try branches in authored order and retain their independent issues if none accepts. */
export function union<const Definitions extends readonly [Reader<unknown>, ...Reader<unknown>[]]>(
	definitions: Definitions,
): JsonReader<Output<Definitions[number]>, Input<Definitions[number]>> {
	const owned = [...definitions];
	if (owned.length === 0) throw new TypeError('A union needs at least one branch.');
	return build(
		(value, policy) => {
			const issues: StandardSchemaV1.Issue[] = [];
			// A failed earlier branch may exhaust its report budget, but cannot prevent
			// a later branch from accepting. Discard earlier truncation on success.
			const before = policy.truncated;
			for (const definition of owned) {
				try {
					const valueRead = child(definition, value, policy) as Output<Definitions[number]>;
					policy.truncated = before;
					return valueRead;
				} catch (error) {
					if (!(error instanceof SchemaValidationError)) throw error;
					append(issues, error.issues, policy);
				}
			}
			throw new SchemaValidationError(issues);
		},
		owned.every(hasIdentity),
		(io, options) => ({ anyOf: owned.map((definition) => jsonSchema(definition, io, options)) }),
		{
			input: owned.some((definition) => omissions.get(definition)?.input),
			output: owned.some((definition) => omissions.get(definition)?.output),
		},
	);
}

/** Validate string-keyed dictionaries. Finite key rules do not imply every possible key is present. */
export function record<KeySchema extends Reader<string>, ValueSchema extends Reader<unknown>>(
	key: KeySchema,
	value: ValueSchema,
): JsonReader<
	Partial<Record<Output<KeySchema>, Output<ValueSchema>>>,
	Partial<Record<Input<KeySchema> & string, Input<ValueSchema>>>
> {
	return build(
		(input, policy) => {
			if (!recordCore.is(input)) reject('Expected a record containing own enumerable data properties.');
			const output: Record<string, unknown> = Object.create(null);
			const issues: StandardSchemaV1.Issue[] = [];
			for (const name of Object.keys(input)) {
				if (full(issues, policy)) break;
				const parsedKey = property(key, name, name, issues, policy);
				const parsedValue = property(value, input[name], name, issues, policy);
				if (parsedKey !== undefined) {
					if (Object.hasOwn(output, parsedKey)) {
						append(issues, [{ message: 'Transformed record keys collide.', path: [name] }], policy);
					} else output[parsedKey] = parsedValue;
				}
			}
			if (issues.length > 0) throw new SchemaValidationError(issues);
			return output as Partial<Record<Output<KeySchema>, Output<ValueSchema>>>;
		},
		hasIdentity(key) && hasIdentity(value),
		(io, options) => ({
			type: 'object',
			propertyNames: jsonSchema(key, io, options),
			additionalProperties: jsonSchema(value, io, options),
		}),
	);
}
