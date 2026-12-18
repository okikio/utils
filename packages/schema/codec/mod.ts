/**
 * Keep reading and writing rules together when external data differs from application values.
 * For example, an HTTP timestamp arrives as text but application code uses a Date.
 * Decoding checks incoming text and creates the Date; encoding checks the Date and
 * returns the outgoing text. Keeping those rules together prevents one direction
 * from retaining an old format after the other changes.
 *
 * Use a codec for an HTTP field, queue payload or stored value. Each direction runs
 * its declared validation and conversion. A round trip need not reproduce the same
 * spelling: converting timestamp text to Date can intentionally normalize it.
 * A codec does not send the value, serialize live resources or make data durable.
 *
 * @example
 * ```ts
 * import * as codec from '@okikio/schema/codec';
 * import { DateSchema } from '@okikio/schema/time';
 * const instant = await codec.decode(DateSchema, '2026-01-01T00:00:00.000Z');
 * console.log(await codec.encode(DateSchema, instant));
 * ```
 *
 * @module
 */
import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@standard-schema/spec';
import * as recordCore from '@okikio/collection/record';
import * as schema from '../mod.ts';
import { converters, objectProjection, omissions } from '../reader.ts';
import { hasIdentity } from '../validation.ts';
import type {
	Codec,
	CodecShape,
	Contract,
	ContractEncoded,
	ContractOutput,
	ObjectDecoded,
	ObjectDecodeInput,
	ObjectDirectionPolicy,
	ObjectEncoded,
	ObjectEncodeInput,
	ObjectOptions,
} from './types.ts';

/** Define a codec from explicit decode and encode Standard Schemas. */
export function define<
	DecodeInput,
	Application,
	EncodeInput = Application,
	EncodedValue = DecodeInput,
>(
	input: Readonly<{
		readonly decode: StandardSchemaV1<DecodeInput, Application>;
		readonly encode: StandardSchemaV1<EncodeInput, EncodedValue>;
	}>,
): Codec<DecodeInput, Application, EncodeInput, EncodedValue> {
	recordCore.assert(input, 'codec definition');
	schema.assert(input.decode, 'codec decode schema');
	schema.assert(input.encode, 'codec encode schema');
	return Object.freeze({ kind: 'codec', decode: input.decode, encode: input.encode });
}

/** Return whether a value is a codec definition. */
export function is(value: unknown): value is Codec {
	return typeof value === 'object' && value !== null &&
		(value as { readonly kind?: unknown }).kind === 'codec' &&
		schema.is((value as { readonly decode?: unknown }).decode) &&
		schema.is((value as { readonly encode?: unknown }).encode);
}

/**
 * Read a value from a request, file, or another boundary. Run the codec's decode
 * validator and return the value your application uses. A timestamp codec can
 * take an ISO string and return a Date. Invalid input rejects the promise.
 */
export async function decode<DecodeInput_, Application, EncodeInput_, EncodedValue>(
	definition: Codec<DecodeInput_, Application, EncodeInput_, EncodedValue>,
	value: unknown,
): Promise<Application> {
	assert(definition);
	return await schema.parse(definition.decode, value);
}

/**
 * Prepare an application value for the other side of a boundary. Run the codec's
 * encode validator and return its output. A timestamp codec can take a Date and
 * return an ISO string to put in a response. Invalid input rejects the promise.
 */
export async function encode<DecodeInput_, Application, EncodeInput_, EncodedValue>(
	definition: Codec<DecodeInput_, Application, EncodeInput_, EncodedValue>,
	value: unknown,
): Promise<EncodedValue> {
	assert(definition);
	return await schema.parse(definition.encode, value);
}

/**
 * Use the same validator to read and write a value that keeps the same form in your
 * application and at its boundary. For example, an invoice ID stays a string when
 * you read it from a request and when you send it back.
 *
 * Choose this wrapper when giving the validator its own output returns that value
 * unchanged. Each direction runs the validator, so invalid input still rejects.
 * If reading a timestamp creates a Date, give the codec a separate encoder that
 * turns the Date back into text.
 *
 * @example
 * ```ts
 * import * as schema from '@okikio/schema';
 * import * as codec from '@okikio/schema/codec';
 *
 * const InvoiceId = codec.identity(schema.string({ minLength: 1 }));
 * const id = await codec.decode(InvoiceId, 'inv-42');
 * const outgoing = await codec.encode(InvoiceId, id);
 * console.log(id === outgoing, outgoing); // true inv-42
 * ```
 */
export function identity<InputValue, OutputValue extends InputValue>(
	definition: StandardSchemaV1<InputValue, OutputValue>,
): Codec<InputValue, OutputValue, OutputValue, OutputValue> {
	schema.assert(definition);
	const projection = (definition['~standard'] as Partial<StandardJSONSchemaV1.Props>).jsonSchema;
	const encoder: StandardSchemaV1<OutputValue, OutputValue> = {
		'~standard': {
			version: 1,
			vendor: 'okikio/identity',
			validate: (value: unknown) => definition['~standard'].validate(value),
			...(projection === undefined ? {} : {
				jsonSchema: {
					input: (options: StandardJSONSchemaV1.Options) => projection.output(options),
					output: (options: StandardJSONSchemaV1.Options) => projection.output(options),
				},
			}),
		},
	};
	const omission = omissions.get(definition);
	if (omission?.output) omissions.set(encoder, { input: true, output: true });
	return define({ decode: definition, encode: encoder });
}

/**
 * Read incoming data when the caller accepts either a schema or a codec.
 * A schema returns its validated value. A codec returns the value produced by
 * its decoder. Invalid data rejects the promise in either case.
 */
export async function read<Definition extends Contract>(
	definition: Definition,
	value: unknown,
): Promise<ContractOutput<Definition>> {
	const result = is(definition) ? await decode(definition, value) : await schema.parse(definition, value);
	return result as ContractOutput<Definition>;
}

/**
 * Prepare data to send or save when the caller accepts either a schema or a codec.
 * A codec runs its encoder. A schema such as schema.string() can validate a value
 * again when it declares that the output stays the same. A schema without that
 * declaration rejects with TypeError. Use codec.define() if writing changes the form.
 */
export async function write<Definition extends Contract>(
	definition: Definition,
	value: unknown,
): Promise<ContractEncoded<Definition>> {
	if (is(definition)) return await encode(definition, value) as ContractEncoded<Definition>;
	schema.assert(definition);
	if (!hasIdentity(definition)) {
		throw new TypeError(
			'This schema needs an explicit codec encoder. Use codec.define() or declare an unchanged representation with codec.identity().',
		);
	}
	return await schema.parse(definition, value) as ContractEncoded<Definition>;
}

/** Return the Standard Schema that validates an incoming contract value. */
export function input<Definition extends Contract>(
	definition: Definition,
): Definition extends Codec ? Definition['decode'] : Definition {
	if (is(definition)) return definition.decode as Definition extends Codec ? Definition['decode'] : Definition;
	schema.assert(definition);
	return definition as Definition extends Codec ? Definition['decode'] : Definition;
}

/** Return the explicitly supported application-to-wire schema, rejecting absent inverse semantics. */
export function output<Definition extends Contract>(
	definition: Definition,
): Definition extends Codec ? Definition['encode'] : Definition {
	if (is(definition)) return definition.encode as Definition extends Codec ? Definition['encode'] : Definition;
	schema.assert(definition);
	if (!hasIdentity(definition)) throw new TypeError('This schema has no declared application-to-wire direction.');
	return definition as Definition extends Codec ? Definition['encode'] : Definition;
}

/**
 * Compose codecs while choosing how each direction handles undeclared fields.
 *
 * Both directions strip extras by default. Preserve external fields when a
 * provider can add data independently; select reject for authored outgoing
 * records that should expose misspellings. Declared codecs still validate in
 * either policy, and absent optional fields remain absent.
 */
export function object<const Shape extends CodecShape>(
	shape: Shape,
): Codec<ObjectDecodeInput<Shape>, ObjectDecoded<Shape>, ObjectEncodeInput<Shape>, ObjectEncoded<Shape>>;
/** Explicit direction settings remain precise; optional settings retain the direction's strip default. */
export function object<const Shape extends CodecShape, const Options extends ObjectOptions | undefined>(
	shape: Shape,
	options: Options,
): Codec<
	ObjectDecodeInput<Shape, ObjectDirectionPolicy<Options, 'decode'>>,
	ObjectDecoded<Shape, ObjectDirectionPolicy<Options, 'decode'>>,
	ObjectEncodeInput<Shape, ObjectDirectionPolicy<Options, 'encode'>>,
	ObjectEncoded<Shape, ObjectDirectionPolicy<Options, 'encode'>>
>;
/** Build an object contract from the declared fields and unknown-key policy. */
export function object<const Shape extends CodecShape>(
	shape: Shape,
	options: ObjectOptions = {},
): Codec<
	ObjectDecodeInput<Shape, schema.UnknownKeys>,
	ObjectDecoded<Shape, schema.UnknownKeys>,
	ObjectEncodeInput<Shape, schema.UnknownKeys>,
	ObjectEncoded<Shape, schema.UnknownKeys>
> {
	recordCore.assert(shape, 'codec shape');
	recordCore.assert(options, 'codec object options');
	recordCore.assert(options.decode ?? {}, 'codec decode options');
	recordCore.assert(options.encode ?? {}, 'codec encode options');
	const decodePolicy = options.decode?.unknownKeys ?? 'strip';
	const encodePolicy = options.encode?.unknownKeys ?? 'strip';
	for (const policy of [decodePolicy, encodePolicy]) {
		if (!['reject', 'strip', 'preserve'].includes(policy)) throw new TypeError('Invalid unknown-key policy.');
	}
	const entries = Object.entries(shape);
	for (const [key, definition] of entries) {
		if (key.length === 0) throw new TypeError('Codec object keys must not be empty.');
		assert(definition, `codec object property ${JSON.stringify(key)}`);
	}
	const frozenShape = freezeRecord(shape);
	return define({
		decode: objectSchema<Shape, schema.UnknownKeys>(frozenShape, 'decode', decodePolicy),
		encode: objectSchema<Shape, schema.UnknownKeys>(frozenShape, 'encode', encodePolicy),
	});
}

/** An omitted object field has no JSON value. Its present values follow the wrapped direction. */
const present = new WeakMap<StandardSchemaV1, StandardSchemaV1>();

/** Allow a codec value to be omitted as `undefined` in both directions. */
export function optional<DecodeInput_, Application, EncodeInput_, EncodedValue>(
	definition: Codec<DecodeInput_, Application, EncodeInput_, EncodedValue>,
): Codec<DecodeInput_ | undefined, Application | undefined, EncodeInput_ | undefined, EncodedValue | undefined> {
	assert(definition);
	return define({
		decode: optionalSchema(definition.decode),
		encode: optionalSchema(definition.encode),
	});
}

/** Allow a codec value to be `null` in both directions. */
export function nullable<DecodeInput_, Application, EncodeInput_, EncodedValue>(
	definition: Codec<DecodeInput_, Application, EncodeInput_, EncodedValue>,
): Codec<DecodeInput_ | null, Application | null, EncodeInput_ | null, EncodedValue | null> {
	assert(definition);
	return define({
		decode: nullableSchema(definition.decode),
		encode: nullableSchema(definition.encode),
	});
}

/** Compose a codec for arrays of another codec. */
export function array<DecodeInput_, Application, EncodeInput_, EncodedValue>(
	definition: Codec<DecodeInput_, Application, EncodeInput_, EncodedValue>,
): Codec<readonly DecodeInput_[], readonly Application[], readonly EncodeInput_[], readonly EncodedValue[]> {
	assert(definition);
	return define({
		decode: arraySchema(definition.decode),
		encode: arraySchema(definition.encode),
	});
}

/** Assert that a value is a codec definition. */
export function assert(value: unknown, name = 'codec'): asserts value is Codec {
	if (!is(value)) throw new TypeError(`${name} must contain Standard Schema decode and encode contracts.`);
}

/**
 * Builds the object schema used to validate data entering bidirectional codec composition.
 *
 * @internal
 */
function objectSchema<Shape extends CodecShape, Policy extends schema.UnknownKeys>(
	shape: Shape,
	direction: 'decode',
	policy: Policy,
): StandardSchemaV1<ObjectDecodeInput<Shape, Policy>, ObjectDecoded<Shape, Policy>>;
/**
 * Builds the object schema used to validate data entering bidirectional codec composition.
 *
 * @internal
 */
function objectSchema<Shape extends CodecShape, Policy extends schema.UnknownKeys>(
	shape: Shape,
	direction: 'encode',
	policy: Policy,
): StandardSchemaV1<ObjectEncodeInput<Shape, Policy>, ObjectEncoded<Shape, Policy>>;
/**
 * Build one direction from the same captured shape. Validate declared fields
 * sequentially, prefix child issues with their property, and keep omission
 * distinct from an explicitly present undefined value.
 *
 * @internal
 */
function objectSchema<Shape extends CodecShape>(
	shape: Shape,
	direction: 'decode' | 'encode',
	policy: schema.UnknownKeys,
): StandardSchemaV1<Record<string, unknown>, Record<string, unknown>> {
	const entries = Object.entries(shape);
	const names = new Set(entries.map(([key]) => key));
	const fields = entries.map(([key, definition]) => [key, definition[direction]] as const);
	return {
		'~standard': {
			version: 1,
			vendor: '@okikio/schema/codec',
			...converters(objectProjection(fields, policy, present)),
			/**
			 * Apply the selected unknown-key policy and collect declared-field issues
			 * without publishing a partial record.
			 *
			 * @internal
			 */
			async validate(value: unknown) {
				if (!recordCore.is(value)) return { issues: [{ message: 'Expected an ordinary data object.' }] };
				const output: Record<string, unknown> = Object.create(null);
				const issues: StandardSchemaV1.Issue[] = [];
				for (const key of Object.keys(value)) {
					if (names.has(key)) continue;
					if (policy === 'reject') issues.push({ message: 'Unknown object property.', path: [key] });
					else if (policy === 'preserve') output[key] = value[key];
				}
				for (const [key, definition] of entries) {
					const present = Object.hasOwn(value, key);
					const child = await definition[direction]['~standard'].validate(present ? value[key] : undefined);
					if (child.issues !== undefined) issues.push(...schema.prefixIssues(child.issues, key));
					else if (present || child.value !== undefined) output[key] = child.value;
				}
				return issues.length > 0 ? { issues: Object.freeze(issues) } : { value: Object.freeze(output) };
			},
		},
	};
}

/**
 * Short-circuit undefined; every other input retains the child direction's
 * synchronous or asynchronous validation result.
 *
 * @internal
 */
function optionalSchema<Input, Output>(
	definition: StandardSchemaV1<Input, Output>,
): StandardSchemaV1<Input | undefined, Output | undefined> {
	const optional: StandardSchemaV1<Input | undefined, Output | undefined> = {
		'~standard': {
			version: 1,
			vendor: '@okikio/schema/codec',
			/**
			 * Accept undefined without calling the child validator.
			 *
			 * @internal
			 */
			validate(value: unknown) {
				return value === undefined ? { value: undefined } : definition['~standard'].validate(value);
			},
		},
	};
	omissions.set(optional, { input: true, output: true });
	present.set(optional, present.get(definition) ?? definition);
	return optional;
}

/**
 * Short-circuit null without treating missing/undefined as null.
 *
 * @internal
 */
function nullableSchema<Input, Output>(
	definition: StandardSchemaV1<Input, Output>,
): StandardSchemaV1<Input | null, Output | null> {
	return {
		'~standard': {
			version: 1,
			vendor: '@okikio/schema/codec',
			...converters((io, options) => ({
				anyOf: [schema.jsonSchema(definition, io, options), { type: 'null' }],
			})),
			/**
			 * Accept null without calling the child validator.
			 *
			 * @internal
			 */
			validate(value: unknown) {
				return value === null ? { value: null } : definition['~standard'].validate(value);
			},
		},
	};
}

/**
 * Validate items sequentially in one direction and prefix every child issue
 * with its original numeric index. Freeze the output only after all items pass.
 *
 * @internal
 */
function arraySchema<Input, Output>(
	definition: StandardSchemaV1<Input, Output>,
): StandardSchemaV1<readonly Input[], readonly Output[]> {
	return {
		'~standard': {
			version: 1,
			vendor: '@okikio/schema/codec',
			...converters((io, options) => ({
				type: 'array',
				items: schema.jsonSchema(definition, io, options),
			})),
			/**
			 * Await each item before moving on; vendor exceptions propagate, while
			 * expected issues accumulate with the source index.
			 *
			 * @internal
			 */
			async validate(value: unknown) {
				if (!Array.isArray(value)) return { issues: [{ message: 'Expected an array.' }] };
				const output: Output[] = [];
				const issues: StandardSchemaV1.Issue[] = [];
				for (let index = 0; index < value.length; index += 1) {
					const child = await definition['~standard'].validate(value[index]);
					if (child.issues !== undefined) issues.push(...schema.prefixIssues(child.issues, index));
					else output.push(child.value);
				}
				return issues.length > 0 ? { issues: Object.freeze(issues) } : { value: Object.freeze(output) };
			},
		},
	};
}

/** Snapshot a validated codec record without dropping data properties. @internal */
function freezeRecord<Value extends Readonly<Record<string, unknown>>>(value: Value): Readonly<Value> {
	return recordCore.snapshot(value, 'codec record');
}

export type {
	Codec,
	CodecShape,
	Contract,
	ContractEncoded,
	ContractInput,
	ContractOutput,
	Decoded,
	DecodeInput,
	Encoded,
	EncodeInput,
	ObjectDecoded,
	ObjectDecodeInput,
	ObjectDirectionPolicy,
	ObjectEncoded,
	ObjectEncodeInput,
	ObjectOptions,
	OptionalFields,
} from './types.ts';
export type { StandardSchemaV1, StandardTypedV1 } from '@standard-schema/spec';
export { discriminated, record, tuple, type TupleType } from './composites.ts';
