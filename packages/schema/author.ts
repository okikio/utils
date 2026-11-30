/** Object readers, recursive readers and object helpers such as `extend`, `pick` and `omit`. The other readers live in `scalars.ts`, `wrappers.ts` and `collections.ts`, and this module re-exports them. @module */
import type { StandardSchemaV1 } from '@standard-schema/spec';
import * as recordCore from '@okikio/collection/record';
import { hasIdentity, jsonSchema, reject, SchemaValidationError } from './validation.ts';
import type { JsonReader, Reader } from './validation.ts';
import {
	objectDefinitions,
	type ObjectFields,
	type ObjectInput,
	type ObjectOptions,
	type ObjectOutput,
	type ObjectPolicy,
	type ObjectReader,
	type RecursionOptions,
	type ResolveObjectPolicy,
	type Shape,
	type UnknownKeys,
} from './shapes.ts';
import { append, build, child, full, omissions, property, type RecursiveFrameType, recursiveReads } from './reader.ts';
export { array, record, tuple, union } from './collections.ts';
export { defaults, nullable, optional, refine, transform } from './wrappers.ts';
export { boolean, coerce, date, guard, json, literal, number, oneOf, string, unknown } from './scalars.ts';
export type { Coercion } from './scalars.ts';
export type {
	NumberOptions,
	ObjectFields,
	ObjectInput,
	ObjectOptions,
	ObjectOutput,
	ObjectPolicy,
	objectPolicy,
	ObjectReader,
	objectShape,
	OptionalInputKeys,
	OptionalOutputKeys,
	RecursionOptions,
	ResolveObjectPolicy,
	Shape,
	StringOptions,
	UnknownInput,
	UnknownKeys,
	UnknownOutput,
} from './shapes.ts';

/**
 * Resolve a synchronous schema on its first validation, supporting self and
 * mutual recursion. A successful factory is cached; a factory failure propagates
 * and may be retried on a later invocation. It is never invoked by JSON Schema
 * inspection. Recursive projection is explicitly unsupported, rather than
 * expanding forever or fabricating a reference document.
 *
 * Before validation, iterative traversal rejects cycles, accessors and excess
 * nodes/depth in arrays and plain records. Shared acyclic references are valid
 * but count each visit. Other host values remain opaque leaves. This bounds
 * visited input values, not private validator allocations or Object.keys' own
 * key enumeration. Opaque foreign callbacks still own their internal traversal.
 */
export function lazy<Value, InputValue = Value>(
	factory: () => Reader<Value, InputValue>,
	options: RecursionOptions,
): JsonReader<Value, InputValue> {
	const { maximumDepth, maximumNodes } = options;
	if (
		!Number.isSafeInteger(maximumDepth) || maximumDepth < 1 || maximumDepth > 128 ||
		!Number.isSafeInteger(maximumNodes) || maximumNodes < 1
	) {
		throw new RangeError('Recursive schemas require maximumDepth 1..128 and positive maximumNodes.');
	}
	let resolved: Reader<Value, InputValue> | undefined;
	const definition: JsonReader<Value, InputValue> = build((value, policy) => {
		let state = recursiveReads.get(policy);
		if (state === undefined) {
			state = { checked: new Map(), depth: 0 };
			recursiveReads.set(policy, state);
		}
		if (state.depth >= maximumDepth) reject('Recursive schema exceeds maximumDepth.');
		let checked = state.checked.get(definition);
		if (checked === undefined) {
			checked = new Set();
			state.checked.set(definition, checked);
		}
		if (value === null || typeof value !== 'object' || !checked.has(value)) {
			checkRecursive(value, maximumDepth, maximumNodes, checked);
		}
		if (resolved === undefined) {
			const candidate = factory();
			if (candidate === definition || typeof candidate?.parse !== 'function') {
				throw new TypeError('Recursive schema factory must return a different synchronous reader.');
			}
			resolved = candidate;
		}
		state.depth++;
		try {
			return child(resolved, value, policy);
		} finally {
			state.depth--;
		}
	}, false);
	return definition;
}

/** DFS retains only an ancestor path and iterator frames; sibling count does not create a pending-node queue. */
function checkRecursive(value: unknown, maximumDepth: number, maximumNodes: number, checked: Set<object>): void {
	const visited = new Set<object>();
	const active = new WeakSet<object>();
	const stack: RecursiveFrameType[] = [];
	let current = value;
	let visits = 0;
	while (true) {
		if (++visits > maximumNodes) reject('Recursive input exceeds maximumNodes.');
		if (
			current !== null && typeof current === 'object' &&
			(Array.isArray(current) || Object.getPrototypeOf(current) === Object.prototype ||
				Object.getPrototypeOf(current) === null)
		) {
			if (active.has(current)) reject('Recursive input contains a cycle.');
			if (stack.length >= maximumDepth) reject('Recursive input exceeds maximumDepth.');
			active.add(current);
			visited.add(current);
			stack.push({ owner: current, keys: Object.keys(current), index: 0 });
		}
		let found = false;
		while (stack.length !== 0) {
			const frame = stack[stack.length - 1]!;
			if (frame.index === frame.keys.length) {
				active.delete(frame.owner);
				stack.pop();
				continue;
			}
			const descriptor = Object.getOwnPropertyDescriptor(frame.owner, frame.keys[frame.index++]!);
			if (descriptor === undefined || !('value' in descriptor)) reject('Recursive input requires own data properties.');
			current = descriptor.value;
			found = true;
			break;
		}
		if (!found) {
			for (const object of visited) checked.add(object);
			return;
		}
	}
}

/**
 * Create fresh data records using an explicit unknown-key policy.
 *
 * The default rejects unknown keys so authored configuration misspellings stay
 * visible. Use preserve for evolving external records, or strip to select known
 * fields from those records. All policies still validate declared fields and
 * reject ordinary accessor-backed input without invoking its getters. Proxy
 * traps can still run during inspection. Output containers are fresh; arbitrary
 * preserved fields and leaf values remain borrowed.
 */
export function object<const Fields extends Shape>(fields: Fields): ObjectReader<Fields, 'reject'>;
/** Explicit or optional options retain the exact declared policy and any possible default. */
export function object<const Fields extends Shape, const Options extends ObjectOptions | undefined>(
	fields: Fields,
	options: Options,
): ObjectReader<Fields, ResolveObjectPolicy<Options, 'reject'>>;
export function object<const Fields extends Shape>(
	fields: Fields,
	options: ObjectOptions = {},
): ObjectReader<Fields, UnknownKeys> {
	recordCore.assert(fields, 'schema shape');
	recordCore.assert(options, 'object options');
	const entries = Object.entries(fields);
	const names = new Set(entries.map(([key]) => key));
	const policy = options.unknownKeys ?? 'reject';
	if (!['reject', 'strip', 'preserve'].includes(policy)) throw new TypeError('Invalid unknown-key policy.');
	for (const [, definition] of entries) {
		if (typeof definition.parse !== 'function') {
			throw new TypeError('Object fields require synchronous owned readers.');
		}
	}
	const definition = build<ObjectInput<Fields>, ObjectOutput<Fields>>(
		(value, report) => {
			if (!recordCore.is(value)) reject('Expected an object containing own enumerable data properties.');
			const output: Record<string, unknown> = Object.create(null);
			const issues: StandardSchemaV1.Issue[] = [];
			// Check extra fields separately from declared fields. Stripping a field
			// must not accidentally skip a missing required field or its default.
			for (const key of Object.keys(value)) {
				if (full(issues, report)) break;
				if (!names.has(key)) {
					if (policy === 'reject') append(issues, [{ message: 'Unknown object property.', path: [key] }], report);
					else if (policy === 'preserve') output[key] = value[key];
				}
			}
			for (const [key, definition] of entries) {
				if (full(issues, report)) break;
				const present = Object.hasOwn(value, key);
				const parsed = property(definition, present ? value[key] : undefined, key, issues, report);
				// Preserve explicit undefined, but keep an omitted optional field absent.
				// A default produces a value and therefore creates the output field.
				if (present || parsed !== undefined) output[key] = parsed;
			}
			if (issues.length > 0) throw new SchemaValidationError(issues);
			return output as ObjectOutput<Fields>;
		},
		entries.every(([, definition]) => hasIdentity(definition)),
		(io, projectionOptions) => {
			const properties: Record<string, unknown> = Object.create(null);
			const required: string[] = [];
			for (const [key, definition] of entries) {
				properties[key] = jsonSchema(definition, io, projectionOptions);
				if (!(omissions.get(definition)?.[io] ?? false)) required.push(key);
			}
			return {
				type: 'object',
				properties,
				required,
				// Stripping accepts extra input but removes those properties from its output.
				additionalProperties: policy === 'preserve' || io === 'input' && policy === 'strip',
			};
		},
	);
	objectDefinitions.set(definition, { fields: Object.freeze(Object.fromEntries(entries)), unknownKeys: policy });
	return definition as ObjectReader<Fields, UnknownKeys>;
}

/**
 * Extend a shape while retaining its unknown-key policy unless explicitly replaced.
 *
 * Added fields replace overlapping fields in both the inferred type and runtime
 * checks. Extending a plain shape uses the same strict default as object().
 */
export function extend<
	const Base extends Shape | ObjectReader<Shape, UnknownKeys>,
	const Added extends Shape,
>(base: Base, added: Added): ObjectReader<Omit<ObjectFields<Base>, keyof Added> & Added, ObjectPolicy<Base>>;
/** An omitted replacement policy keeps the base policy, even when the options type names another policy. */
export function extend<
	const Base extends Shape | ObjectReader<Shape, UnknownKeys>,
	const Added extends Shape,
	const Options extends ObjectOptions | undefined,
>(
	base: Base,
	added: Added,
	options: Options,
): ObjectReader<Omit<ObjectFields<Base>, keyof Added> & Added, ResolveObjectPolicy<Options, ObjectPolicy<Base>>>;
export function extend<
	const Base extends Shape | ObjectReader<Shape, UnknownKeys>,
	const Added extends Shape,
>(
	base: Base,
	added: Added,
	options: ObjectOptions = {},
): ObjectReader<Omit<ObjectFields<Base>, keyof Added> & Added, UnknownKeys> {
	const retained = objectDefinitions.get(base);
	const shape = retained?.fields ?? base;
	recordCore.assert(shape, 'base shape');
	recordCore.assert(added, 'added shape');
	recordCore.assert(options, 'object options');
	const fields = { ...shape, ...added } as Omit<ObjectFields<Base>, keyof Added> & Added;
	const unknownKeys = options.unknownKeys ?? retained?.unknownKeys ?? 'reject';
	return object(fields, { unknownKeys });
}

/** Select owned object fields while preserving field identity, optionality and unknown-key policy. Foreign shape introspection rejects. */
export function pick<
	const Fields extends Shape,
	Policy extends UnknownKeys,
	const Keys extends readonly (keyof Fields & string)[],
>(
	base: ObjectReader<Fields, Policy>,
	keys: Keys,
): ObjectReader<Pick<Fields, Keys[number]>, Policy> {
	const retained = objectDefinitions.get(base);
	if (retained === undefined) throw new TypeError('pick requires an owned object schema.');
	return object(recordCore.pick(retained.fields, keys) as Pick<Fields, Keys[number]>, {
		unknownKeys: retained.unknownKeys,
	}) as ObjectReader<Pick<Fields, Keys[number]>, Policy>;
}

/** Remove owned object fields without resetting strip/preserve policy or decoding a retained field twice. */
export function omit<
	const Fields extends Shape,
	Policy extends UnknownKeys,
	const Keys extends readonly (keyof Fields & string)[],
>(
	base: ObjectReader<Fields, Policy>,
	keys: Keys,
): ObjectReader<Omit<Fields, Keys[number]>, Policy> {
	const retained = objectDefinitions.get(base);
	if (retained === undefined) throw new TypeError('omit requires an owned object schema.');
	return object(recordCore.omit(retained.fields, keys) as Omit<Fields, Keys[number]>, {
		unknownKeys: retained.unknownKeys,
	}) as ObjectReader<Omit<Fields, Keys[number]>, Policy>;
}
