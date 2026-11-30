/** Types that describe object shapes, unknown-key policies and reader options. @module */
import type { JsonReader, Reader } from './validation.ts';
import type { Input, Output } from './types.ts';

/** A synchronous schema accepted by native composition. Third-party and async validation remains available through parse(). */
export type Shape = Readonly<Record<string, Reader<unknown>>>;

/** Fields whose declared input permits omission. */
export type OptionalInputKeys<Fields extends Shape> = {
	[Key in keyof Fields]: undefined extends Input<Fields[Key]> ? Key : never;
}[keyof Fields];

/** Fields whose validated output may be absent. */
export type OptionalOutputKeys<Fields extends Shape> = {
	[Key in keyof Fields]: undefined extends Output<Fields[Key]> ? Key : never;
}[keyof Fields];

/** Input record inferred from an object schema, including optional properties. */
export type ObjectInput<Fields extends Shape> =
	& { [Key in Exclude<keyof Fields, OptionalInputKeys<Fields>>]: Input<Fields[Key]> }
	& { [Key in OptionalInputKeys<Fields>]?: Input<Fields[Key]> };

/** Output record inferred from an object schema, including optional properties. */
export type ObjectOutput<Fields extends Shape> =
	& { [Key in Exclude<keyof Fields, OptionalOutputKeys<Fields>>]: Output<Fields[Key]> }
	& { [Key in OptionalOutputKeys<Fields>]?: Output<Fields[Key]> };

/** Type-only shape identity keeps extension inference exact without exposing a mutable schema record. */
declare const objectShape: unique symbol;

/** Type-only policy identity keeps extension behavior aligned with its inferred result. */
declare const objectPolicy: unique symbol;

/** How an object validator treats undeclared own data properties. */
export type UnknownKeys = 'reject' | 'strip' | 'preserve';

/** Accept named interfaces and extra literal properties without weakening declared field types. */
export type UnknownInput<Policy extends UnknownKeys, Known = unknown> = Policy extends 'reject' ? Known
	: Known | (Known & Record<string, unknown>);

/** Only preserving objects expose undeclared values on output. */
export type UnknownOutput<Policy extends UnknownKeys> = Policy extends 'preserve' ? Record<string, unknown> : unknown;

/** Object reader retaining both its field definitions and unknown-key policy for exact extension. */
export interface ObjectReader<Fields extends Shape, Policy extends UnknownKeys = 'reject'>
	extends JsonReader<ObjectOutput<Fields> & UnknownOutput<Policy>, UnknownInput<Policy, ObjectInput<Fields>>> {
	/** Phantom field identity; the runtime retains the shape privately. */
	readonly [objectShape]: Fields;
	/** Phantom policy identity; no mutable runtime metadata is exposed. */
	readonly [objectPolicy]: Policy;
}

/** Extract a retained object schema shape or accept a directly authored shape. */
export type ObjectFields<Value extends Shape | ObjectReader<Shape, UnknownKeys>> = Value extends
	ObjectReader<infer Fields, UnknownKeys> ? Fields
	: Value extends Shape ? Value
	: never;

/** A directly authored shape starts strict; an existing reader retains its policy. */
export type ObjectPolicy<Value> = Value extends ObjectReader<Shape, infer Policy> ? Policy : 'reject';

/** Private snapshots support extension without letting callers mutate fields or reset policy accidentally. */
export const objectDefinitions = new WeakMap<object, Readonly<{ fields: Shape; unknownKeys: UnknownKeys }>>();

/**
 * String constraints count Unicode code points, as JSON Schema does.
 *
 * A supplementary character such as an emoji counts once. Combining marks
 * remain separate code points; these limits do not count displayed graphemes.
 */
export interface StringOptions {
	/** Minimum length, inclusive; omitted means zero. */
	readonly minLength?: number;
	/** Maximum length, inclusive; omitted means unbounded. */
	readonly maxLength?: number;
	/**
	 * Pattern tested from index zero on every read without changing the caller's expression.
	 * Validation preserves its flags. JSON conversion requires Unicode `u` mode and
	 * rejects case-insensitive, multiline, dot-all, sticky and Unicode-set matching.
	 */
	readonly pattern?: RegExp;
}

/** Finite-number constraints. Infinity and NaN are always rejected. */
export interface NumberOptions {
	/** Require a safe integer instead of any finite number. */
	readonly integer?: boolean;
	/** Inclusive lower bound. */
	readonly minimum?: number;
	/** Inclusive upper bound. */
	readonly maximum?: number;
	/** Exclusive lower bound. */
	readonly exclusiveMinimum?: number;
	/** Exclusive upper bound. */
	readonly exclusiveMaximum?: number;
}

/** Object key policy. Rejection is the default so configuration misspellings stay visible. */
export interface ObjectOptions<Policy extends UnknownKeys = UnknownKeys> {
	/** Reject, strip, or retain undeclared own data keys. */
	readonly unknownKeys?: Policy;
}

/** Resolve an options value without treating an optional policy as a guarantee that it was supplied. */
export type ResolveObjectPolicy<Options, Default extends UnknownKeys> = Options extends object
	? 'unknownKeys' extends keyof Options
		? Extract<Options['unknownKeys'], UnknownKeys> | (undefined extends Options['unknownKeys'] ? Default : never)
	: Default
	: Default;

/** Bounds for recursive native schemas, independent of retained error-report limits. */
export interface RecursionOptions {
	/** Maximum nested plain-record/array depth and nested lazy calls, 1 through 128. */
	readonly maximumDepth: number;
	/** Maximum visited values, including leaves and repeated references. */
	readonly maximumNodes: number;
}
export type { objectPolicy, objectShape };
