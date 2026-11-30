/** Readers that wrap another reader: optional, nullable, defaults, refinement and transforms. @module */
import { hasIdentity, jsonSchema, reject } from './validation.ts';
import type { JsonReader, Reader } from './validation.ts';
import type { Input, Output } from './types.ts';
import { build, child, omissions } from './reader.ts';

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

/** Supply a freshly obtained default only for undefined, then validate it with every original constraint. */
export function defaults<Definition extends Reader<unknown>>(
	definition: Definition,
	supply: () => Input<Definition>,
): JsonReader<Output<Definition>, Input<Definition> | undefined> {
	return build(
		(value, policy) => child(definition, value === undefined ? supply() : value, policy) as Output<Definition>,
		hasIdentity(definition),
		(io, options) => jsonSchema(definition, io, options),
		{ input: true, output: omissions.get(definition)?.output ?? false },
	);
}

/** Add a predicate without mutating child issues. Arbitrary predicates deliberately have no JSON Schema projection. */
export function refine<Definition extends Reader<unknown>>(
	definition: Definition,
	predicate: (value: Output<Definition>) => boolean,
	message: string,
): JsonReader<Output<Definition>, Input<Definition>> {
	return build((value, policy) => {
		const parsed = child(definition, value, policy) as Output<Definition>;
		if (!predicate(parsed)) reject(message);
		return parsed;
	}, hasIdentity(definition));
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
			if (io === 'output') throw new TypeError('A transformed output requires an explicit JSON Schema projection.');
			return jsonSchema(definition, 'input', options);
		},
		{ input: omissions.get(definition)?.input ?? false, output: false },
	);
}
