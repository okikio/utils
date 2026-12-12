/** The shared machinery that every schema reader uses: issue budgets, paths and the reader builder. @module */
import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@standard-schema/spec';
import { identify, jsonSchema, SchemaValidationError } from './validation.ts';
import type { JsonReader, Reader } from './validation.ts';
import type { UnknownKeys } from './shapes.ts';
import type { Output } from './types.ts';

// These symbols have no runtime value. Type-only exports let declarations name
// the retained shape and policy without exposing mutable runtime metadata.

/** Internal JSON projection is evaluated per request so consumers receive independent documents. */
type Projection = (io: 'input' | 'output', options: StandardJSONSchemaV1.Options) => Record<string, unknown>;

/** Omission metadata belongs to the owned reader and never executes validators while producing a JSON Schema. */
export const omissions = new WeakMap<object, Readonly<{ input: boolean; output: boolean }>>();

/** Both native objects and codec directions follow the same property omission and unknown-key rules. */
export function objectProjection(
	entries: readonly (readonly [string, StandardSchemaV1])[],
	policy: UnknownKeys,
	present?: WeakMap<StandardSchemaV1, StandardSchemaV1>,
): Projection {
	return (io, options) => {
		const properties: Record<string, unknown> = Object.create(null);
		const required: string[] = [];
		for (const [key, definition] of entries) {
			properties[key] = jsonSchema(present?.get(definition) ?? definition, io, options);
			if (!omissions.get(definition)?.[io]) required.push(key);
		}
		return {
			type: 'object',
			properties,
			required,
			additionalProperties: policy === 'preserve' || io === 'input' && policy === 'strip',
		};
	};
}

/** Forward the requested direction and draft without running the validator or assuming its inverse. */
export function converters(project: Projection): Pick<StandardJSONSchemaV1.Props, 'jsonSchema'> {
	return {
		jsonSchema: Object.freeze({
			input: (options: StandardJSONSchemaV1.Options) => project('input', options),
			output: (options: StandardJSONSchemaV1.Options) => project('output', options),
		}),
	};
}

/** One validation owns this report budget; nested reads receive it explicitly, never through mutable global state. */
interface IssueBudget {
	/** Maximum retained issues at each native aggregate. */
	readonly maximumIssues: number;
	/** Maximum retained root-most path segments. */
	readonly maximumPathLength: number;
	/** Evidence was omitted or later invalid siblings were deliberately left unvisited. */
	truncated: boolean;
}

/** Exact native parser capability. Foreign callbacks remain opaque even if they use our vendor string. */
const nativeReaders = new WeakMap<object, (value: unknown, budget: IssueBudget) => unknown>();

/** Per-invocation recursion metadata never leaks into a concurrent or reentrant root parse. */
export const recursiveReads = new WeakMap<IssueBudget, RecursionStateType>();

/** Mutable state belongs to one root validation, including its nested lazy reads. */
interface RecursionStateType {
	/** Each schema definition remembers the object roots already checked against its own bounds. */
	readonly checked: Map<object, Set<object>>;
	/** Active lazy calls, restored in finally so failed reads cannot consume later depth. */
	depth: number;
}

/** Iterative traversal frame avoids using the JavaScript call stack for untrusted input. */
export interface RecursiveFrameType {
	/** Active ancestor identity used to distinguish cycles from repeated sibling references. */
	readonly owner: object;
	/** Own keys captured without invoking property getters. */
	readonly keys: readonly string[];
	/** Next child to visit; advances before entering a nested frame. */
	index: number;
}

/** Validate optional report limits before any authored callback runs. */
function budget(options?: StandardSchemaV1.Options): IssueBudget {
	const input = options as import('./validation.ts').ValidationOptionsType | undefined;
	for (const key of ['maximumIssues', 'maximumPathLength'] as const) {
		const value = input?.[key];
		if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
			throw new TypeError(`${key} must be a positive safe integer.`);
		}
	}
	return {
		maximumIssues: input?.maximumIssues ?? Infinity,
		maximumPathLength: input?.maximumPathLength ?? Infinity,
		truncated: false,
	};
}

/** Pass the invocation budget only to owned readers. Foreign synchronous readers keep their declared parse boundary. */
export function child<Definition extends Reader<unknown>>(
	definition: Definition,
	value: unknown,
	budget: IssueBudget,
): Output<Definition> {
	const read = nativeReaders.get(definition);
	return (read === undefined ? definition.parse(value) : read(value, budget)) as Output<Definition>;
}

/** Bound each retained aggregate before copying child issues or paths. Prefixes retain the root-most evidence. */
export function append(
	issues: StandardSchemaV1.Issue[],
	incoming: readonly StandardSchemaV1.Issue[],
	budget: IssueBudget,
	key?: string | number,
): void {
	for (let index = 0; index < incoming.length; index++) {
		if (issues.length >= budget.maximumIssues) {
			budget.truncated = true;
			break;
		}
		const issue = incoming[index]!;
		const source = issue.path;
		const length = (source?.length ?? 0) + (key === undefined ? 0 : 1);
		if (length > budget.maximumPathLength) budget.truncated = true;
		const path = key === undefined
			? source?.slice(0, budget.maximumPathLength)
			: [key, ...(source?.slice(0, budget.maximumPathLength - 1) ?? [])];
		issues.push({ ...issue, ...(path === undefined ? {} : { path }) });
	}
}

/** After a known rejection fills the report, later sibling validation is deliberately skipped. */
export function full(issues: readonly StandardSchemaV1.Issue[], budget: IssueBudget): boolean {
	if (issues.length < budget.maximumIssues) return false;
	budget.truncated = true;
	return true;
}

/**
 * Construct the native reader without executing any author callback.
 *
 * Validation and projection share the authored definition but stay independent:
 * an opaque guard still validates even though its converter must reject. Private
 * omission and identity metadata lets parent objects describe required fields
 * and lets codecs reuse unchanged outputs without probing a validator.
 */
export function build<InputValue, OutputValue>(
	read: (value: unknown, budget: IssueBudget) => OutputValue,
	identity: boolean,
	project?: Projection,
	omission: Readonly<{ input: boolean; output: boolean }> = { input: false, output: false },
): JsonReader<OutputValue, InputValue> {
	const parse = (value: unknown): OutputValue => read(value, budget());
	const convert = (io: 'input' | 'output', options: StandardJSONSchemaV1.Options): Record<string, unknown> => {
		if (!['draft-2020-12', 'draft-07'].includes(options.target)) {
			throw new TypeError(`Unsupported JSON Schema target ${JSON.stringify(options.target)}.`);
		}
		if (project === undefined) throw new TypeError('This schema cannot be represented faithfully as JSON Schema.');
		return project(io, options);
	};
	const definition: JsonReader<OutputValue, InputValue> = Object.freeze({
		parse,
		'~standard': Object.freeze({
			version: 1 as const,
			vendor: 'okikio',
			/** Return only expected validation issues; implementation failures still throw. */
			validate(value: unknown, options?: StandardSchemaV1.Options): StandardSchemaV1.Result<OutputValue> {
				const policy = budget(options);
				try {
					return { value: read(value, policy) };
				} catch (error) {
					if (error instanceof SchemaValidationError) {
						const issues: StandardSchemaV1.Issue[] = [];
						append(issues, error.issues, policy);
						return { ...{ issues }, ...(policy.truncated ? { truncated: true } : {}) };
					}
					throw error;
				}
			},
			...converters(convert),
		}),
	});
	nativeReaders.set(definition, read);
	omissions.set(definition, omission);
	return identity ? identify(definition) : definition;
}

/** Reject invalid authored bounds before they can make a validator inconsistent. */
export function length(value: number | undefined, name: string): void {
	if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
		throw new TypeError(`${name} must be a non-negative safe integer.`);
	}
}

/** Count a surrogate pair once without allocating an array of every character. */
export function codePointLength(value: string): number {
	let size = 0;
	for (let index = 0; index < value.length; size++) {
		index += value.codePointAt(index)! > 0xFFFF ? 2 : 1;
	}
	return size;
}

/** Prefix a child's copied rejection path and retain all independent property failures. */
export function property<Definition extends Reader<unknown>>(
	definition: Definition,
	value: unknown,
	key: string | number,
	issues: StandardSchemaV1.Issue[],
	policy: IssueBudget,
): Output<Definition> | undefined {
	try {
		return child(definition, value, policy) as Output<Definition>;
	} catch (error) {
		if (!(error instanceof SchemaValidationError)) throw error;
		append(issues, error.issues, policy, key);
		return undefined;
	}
}
