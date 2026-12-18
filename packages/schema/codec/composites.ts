import * as recordCore from '@okikio/collection/record';
import * as schema from '../mod.ts';
import type { Codec } from './types.ts';
import { assert, define } from './mod.ts';

/** Direction-specific tuple representation; input and output may differ at every position. */
export type TupleType<
	Definitions extends readonly Codec[],
	Direction extends 'decode' | 'encode',
	Side extends 'input' | 'output',
> = {
	readonly [Key in keyof Definitions]: Side extends 'input' ? schema.Input<Definitions[Key][Direction]>
		: schema.Output<Definitions[Key][Direction]>;
};

/**
 * Compose fixed-length codecs without guessing inverse transforms. Each direction validates in position order.
 * Sparse/accessor arrays reject before child validation. Only the first invalid child is reported, with its exact index.
 */
export function tuple<const Definitions extends readonly Codec[]>(
	definitions: Definitions,
): Codec<
	TupleType<Definitions, 'decode', 'input'>,
	TupleType<Definitions, 'decode', 'output'>,
	TupleType<Definitions, 'encode', 'input'>,
	TupleType<Definitions, 'encode', 'output'>
> {
	const owned = Object.freeze([...definitions]);
	for (const definition of owned) assert(definition);
	/** Build the selected conversion independently; encoding must never run a decoder as a guessed inverse. */
	const direction = (selected: 'decode' | 'encode') =>
		schema.defineAsync(async (value: unknown) => {
			if (!Array.isArray(value) || value.length !== owned.length) {
				schema.reject('Expected the exact codec tuple length.');
			}
			const descriptors = Object.getOwnPropertyDescriptors(value);
			if (Object.getOwnPropertySymbols(value).length || Object.keys(descriptors).length !== value.length + 1) {
				schema.reject('Expected a dense tuple with no extra properties.');
			}
			for (let index = 0; index < value.length; index++) {
				const descriptor = descriptors[String(index)];
				if (!descriptor?.enumerable || !('value' in descriptor)) {
					schema.reject('Expected own tuple data elements.', [index]);
				}
			}
			const output: unknown[] = [];
			for (let index = 0; index < owned.length; index++) {
				const result = await schema.validate(owned[index]![selected], descriptors[String(index)]!.value);
				if (result.issues !== undefined) {
					throw new schema.SchemaValidationError(schema.prefixIssues(result.issues, index));
				}
				output.push(result.value);
			}
			return Object.freeze(output);
		});
	return define({ decode: direction('decode'), encode: direction('encode') }) as Codec<
		TupleType<Definitions, 'decode', 'input'>,
		TupleType<Definitions, 'decode', 'output'>,
		TupleType<Definitions, 'encode', 'input'>,
		TupleType<Definitions, 'encode', 'output'>
	>;
}

/** Compose string key conversion and value conversion with explicit record admission and collision rejection. */
export function record<Key extends Codec<string, string, string, string>, Value extends Codec>(
	keys: Key,
	values: Value,
	options: Readonly<{ readonly maximumEntries: number }>,
): Codec<
	Readonly<Record<string, schema.Input<Value['decode']>>>,
	Readonly<Record<string, schema.Output<Value['decode']>>>,
	Readonly<Record<string, schema.Input<Value['encode']>>>,
	Readonly<Record<string, schema.Output<Value['encode']>>>
> {
	assert(keys);
	assert(values);
	const maximum = options.maximumEntries;
	if (!Number.isSafeInteger(maximum) || maximum < 0) {
		throw new TypeError('maximumEntries must be a non-negative safe integer.');
	}
	/** Build the selected conversion independently; encoding must never run a decoder as a guessed inverse. */
	const direction = (selected: 'decode' | 'encode') =>
		schema.defineAsync(async (input: unknown) => {
			if (!recordCore.is(input)) schema.reject('Expected an own-data record.');
			const entries = recordCore.entries(input);
			if (entries.length > maximum) schema.reject('Record exceeds maximumEntries.');
			const output: Record<string, unknown> = Object.create(null);
			for (const [key, value] of entries) {
				const mapped = await schema.validate(keys[selected], key);
				if (mapped.issues !== undefined) {
					throw new schema.SchemaValidationError(schema.prefixIssues(mapped.issues, key));
				}
				// Two different input keys may normalize to the same key. Reject that
				// collision rather than silently replacing an earlier converted value.
				if (typeof mapped.value !== 'string' || Object.hasOwn(output, mapped.value)) {
					schema.reject('Record key conversion must produce distinct strings.', [key]);
				}
				const result = await schema.validate(values[selected], value);
				if (result.issues !== undefined) {
					throw new schema.SchemaValidationError(schema.prefixIssues(result.issues, key));
				}
				output[mapped.value] = result.value;
			}
			return Object.freeze(output);
		});
	return define({ decode: direction('decode'), encode: direction('encode') }) as Codec<
		Readonly<Record<string, schema.Input<Value['decode']>>>,
		Readonly<Record<string, schema.Output<Value['decode']>>>,
		Readonly<Record<string, schema.Input<Value['encode']>>>,
		Readonly<Record<string, schema.Output<Value['encode']>>>
	>;
}

/** Select exactly one codec per direction; transformed discriminants require explicit separate selectors. */
export function discriminated<const Variants extends Readonly<Record<string, Codec>>>(
	key: string,
	variants: Variants,
	selectors?: Readonly<
		{
			readonly decode: (value: unknown) => keyof Variants & string;
			readonly encode: (value: unknown) => keyof Variants & string;
		}
	>,
): Codec<
	schema.Input<Variants[keyof Variants]['decode']>,
	schema.Output<Variants[keyof Variants]['decode']>,
	schema.Input<Variants[keyof Variants]['encode']>,
	schema.Output<Variants[keyof Variants]['encode']>
> {
	if (typeof key !== 'string' || !key.length) throw new TypeError('A discriminant field is required.');
	const owned = recordCore.snapshot(variants);
	for (const definition of Object.values(owned)) assert(definition);
	if (selectors !== undefined && (typeof selectors.decode !== 'function' || typeof selectors.encode !== 'function')) {
		throw new TypeError('Both direction selectors are required.');
	}
	const select = (value: unknown): string => {
		if (!recordCore.is(value) || !Object.hasOwn(value, key) || typeof value[key] !== 'string') {
			schema.reject('Expected an own string discriminant.', [key]);
		}
		return value[key] as string;
	};
	/** Build the selected conversion independently; encoding must never run a decoder as a guessed inverse. */
	const direction = (selected: 'decode' | 'encode') => {
		const selector = selectors?.[selected] ?? select;
		return schema.defineAsync(async (value: unknown) => {
			const name = selector(value);
			if (typeof name !== 'string' || !Object.hasOwn(owned, name)) schema.reject('Unknown codec variant.', [key]);
			return await schema.parse(owned[name]![selected], value);
		});
	};
	return define({ decode: direction('decode'), encode: direction('encode') }) as Codec<
		schema.Input<Variants[keyof Variants]['decode']>,
		schema.Output<Variants[keyof Variants]['decode']>,
		schema.Input<Variants[keyof Variants]['encode']>,
		schema.Output<Variants[keyof Variants]['encode']>
	>;
}
