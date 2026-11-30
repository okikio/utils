/** Readers that wrap another reader: optional, nullable, defaults, refinement and transforms. @module */
import { hasIdentity, jsonSchema, reject } from './validation.ts';
import type { JsonReader, Reader } from './validation.ts';
import type { Input, Output } from './types.ts';
import { build, child, omissions } from './reader.ts';
import * as jsonValues from '@okikio/collection/record/json';
import { marking, opaque } from './marks.ts';

/** Make undefined a present value, while object schemas may omit that property altogether. */
export function optional<Definition extends Reader<unknown>>(
	definition: Definition,
): JsonReader<Output<Definition> | undefined, Input<Definition> | undefined> {
	return build(
		(value, policy) => value === undefined ? undefined : child(definition, value, policy) as Output<Definition>,
		hasIdentity(definition),
		(io, options) => jsonSchema(definition, io, options),
		{ input: true, output: true },
	);
}

/** Add null without conflating it with undefined or an omitted property. */
export function nullable<Definition extends Reader<unknown>>(
	definition: Definition,
): JsonReader<Output<Definition> | null, Input<Definition> | null> {
	return build(
		(value, policy) => value === null ? null : child(definition, value, policy) as Output<Definition>,
		hasIdentity(definition),
		(io, options) => ({ anyOf: [jsonSchema(definition, io, options), { type: 'null' }] }),
		omissions.get(definition),
	);
}

/**
 * Supply a default only for undefined, then validate it with every original constraint.
 *
 * Two forms exist:
 *
 * - A **constant** JSON value. Each read gets a fresh copy, and the input projection carries it as `default`, so a
 *   portable contract can give the same default in another language.
 * - A **closure**, called for each read. It can return a new value each time (a time, an id), but no other language can
 *   run it, so a contract projection marks it with `x-opaque: "closure-default"`.
 *
 * @example
 * ```ts
 * import * as schema from '@okikio/schema';
 * const Retries = schema.defaults(schema.number(), 3);
 * const Started = schema.defaults(schema.string(), () => new Date().toISOString());
 * ```
 *
 * @throws {TypeError} When a constant default is not a JSON value.
 */
export function defaults<Definition extends Reader<unknown>>(
	definition: Definition,
	supply: Input<Definition> | (() => Input<Definition>),
): JsonReader<Output<Definition>, Input<Definition> | undefined> {
	const closure = typeof supply === 'function';
	const constant = closure ? undefined : jsonValues.copy(supply);
	const next = closure
		? supply as () => Input<Definition>
		: () => jsonValues.copy(constant as jsonValues.Value) as Input<Definition>;
	return build(
		(value, policy) => child(definition, value === undefined ? next() : value, policy) as Output<Definition>,
		hasIdentity(definition),
		(io, options) => {
			const document = jsonSchema(definition, io, options);
			if (io === 'output') return document;
			if (!closure) return { ...document, default: jsonValues.copy(constant as jsonValues.Value) };
			return marking(options) ? { ...document, ...opaque('closure-default') } : document;
		},
		{ input: true, output: omissions.get(definition)?.output ?? false },
	);
}

/**
 * Add a predicate without mutating child issues. Arbitrary predicates have no JSON Schema projection: a plain projection
 * rejects, and a contract projection marks the place with `x-opaque: "refine"`.
 */
export function refine<Definition extends Reader<unknown>>(
	definition: Definition,
	predicate: (value: Output<Definition>) => boolean,
	message: string,
): JsonReader<Output<Definition>, Input<Definition>> {
	return build(
		(value, policy) => {
			const parsed = child(definition, value, policy) as Output<Definition>;
			if (!predicate(parsed)) reject(message);
			return parsed;
		},
		hasIdentity(definition),
		(io, options) => {
			if (!marking(options)) throw new TypeError('This schema cannot be represented faithfully as JSON Schema.');
			return { ...jsonSchema(definition, io, options), ...opaque('refine') };
		},
	);
}

/**
 * Transform a validated output without assuming the callback is invertible.
 * Input projection describes the source before this callback, which may still
 * reject. It never runs the callback, and output conversion remains unsupported.
 * Author an explicit codec inverse before transporting transformed values.
 */
export function transform<Definition extends Reader<unknown>, Next>(
	definition: Definition,
	convert: (value: Output<Definition>) => Next & (Extract<Next, PromiseLike<unknown>> extends never ? unknown : never),
): JsonReader<Next, Input<Definition>> {
	return build(
		(value, policy) => {
			const output = convert(child(definition, value, policy) as Output<Definition>);
			if (
				output !== null && (typeof output === 'object' || typeof output === 'function') &&
				typeof (output as { then?: unknown }).then === 'function'
			) {
				void Promise.resolve(output).catch(() => undefined);
				throw new TypeError('A synchronous transform returned a Promise; use defineAsync().');
			}
			return output;
		},
		false,
		(io, options) => {
			if (io === 'output') {
				if (marking(options)) return opaque('transform');
				throw new TypeError('A transformed output requires an explicit JSON Schema projection.');
			}
			return jsonSchema(definition, 'input', options);
		},
		{ input: omissions.get(definition)?.input ?? false, output: false },
	);
}
