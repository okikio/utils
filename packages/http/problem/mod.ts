/**
 * Give an expected HTTP rejection a stable type, status and remediation contract.
 *
 * Declare problems on endpoints, map expected domain failures to them and keep unexpected faults in redacted diagnostics. A service owns which details a caller may see.
 *
 * @example
 * ```ts
 * import * as problem from '@okikio/http/problem';
 * const Missing = problem.define({
 * 	id: 'asset.missing',
 * 	type: problem.url('https://problems.invalid/v1', 'asset-missing'),
 * 	status: 404,
 * 	title: 'Asset missing',
 * 	description: 'The asset could not be found.',
 * });
 * const [body, status] = problem.create(Missing, { detail: 'No asset has that ID.' });
 * console.log(status, body.type);
 * ```
 *
 * @module
 */
import type { StandardSchemaV1 } from '@standard-schema/spec';
import * as catalog from '@okikio/collection/catalog';
import * as record from '@okikio/collection/record';
import type { Catalog, CatalogSelection, DefinitionInput } from '@okikio/collection/catalog';
import { mergeHeaders } from '@okikio/http/response/headers';

import type {
	CreateProblemOptions,
	ProblemBody,
	ProblemDefinition,
	ProblemDefinitionInput,
	ProblemExtensionContract,
	ProblemHeaders,
	ProblemResult,
	ProblemResultMetadata,
	ProblemStatus,
} from './types.ts';
import {
	snapshotExamples,
	snapshotExtensionContract,
	snapshotOccurrenceExtensions,
	snapshotProvider,
	snapshotRetry,
} from './document.ts';

const problemResultMetadata = new WeakMap<ReadonlyArray<unknown>, ProblemResultMetadata>();
const CANONICAL_MEMBERS = Object.freeze({ type: true, title: true, status: true, detail: true, instance: true });

/**
 * Resolve one stable problem type URL below a caller-owned namespace.
 *
 * This is a convenience for `new URL(path, base)`. The helper normalizes the
 * base pathname so callers do not accidentally replace its final segment when
 * they omit a trailing slash.
 */
export function url(base: string | URL, path: string): string {
	const root = new URL(base);
	if (!root.pathname.endsWith('/')) root.pathname += '/';
	return new URL(path.replace(/^\/+/, ''), root).href;
}

/**
 * Create a reusable resolver for one caller-owned problem type namespace.
 *
 * This is equivalent to repeatedly calling `url(base, path)`. It is useful when
 * a package defines several RFC 9457 problem types below one stable base URL.
 */
export function namespace(base: string | URL): (path: string) => string {
	const root = new URL(base);
	if (!root.pathname.endsWith('/')) root.pathname += '/';
	return (path: string) => new URL(path.replace(/^\/+/, ''), root).href;
}

/** Define one immutable RFC 9457 problem contract. */
export function define<
	const Extensions extends ProblemExtensionContract | undefined = undefined,
	const Status extends ProblemStatus = ProblemStatus,
>(input: ProblemDefinitionInput<Extensions, Status>): ProblemDefinition<Extensions, Status> {
	record.assert(input, 'Problem definition');
	assertDefinition(input);
	const examples = input.examples === undefined ? undefined : snapshotExamples(input.examples);
	const retry = input.retry === undefined ? undefined : snapshotRetry(input.retry);
	const provider = input.provider === undefined ? undefined : snapshotProvider(input.provider);
	const extensions = input.extensions === undefined ? undefined : snapshotExtensionContract(input.extensions);
	return Object.freeze(
		{
			id: input.id,
			type: input.type,
			status: input.status,
			title: input.title,
			description: input.description,
			kind: 'problem',
			exposure: input.exposure ?? 'public',
			...(input.remediation === undefined ? {} : { remediation: input.remediation }),
			...(input.externalDocumentation === undefined ? {} : { externalDocumentation: input.externalDocumentation }),
			...(input.localizationKey === undefined ? {} : { localizationKey: input.localizationKey }),
			...(input.severity === undefined ? {} : { severity: input.severity }),
			...(examples === undefined ? {} : { examples }),
			...(retry === undefined ? {} : { retry }),
			...(provider === undefined ? {} : { provider }),
			...(extensions === undefined ? {} : { extensions }),
		} satisfies ProblemDefinition<Extensions, Status>,
	);
}

/** Create a named immutable problem catalog. */
export function problemCatalog<
	const Namespace extends string,
	const Entries extends Readonly<Record<PropertyKey, ProblemDefinition>>,
>(namespace: Namespace, entries: Entries): Catalog<Entries[keyof Entries], Entries> {
	return catalog.create(namespace, entries);
}

/** Select an immutable key-preserving problem subset. */
export function select<
	const Entries extends Readonly<Record<PropertyKey, ProblemDefinition>>,
	const Keys extends readonly (keyof Entries & string)[],
>(
	source: Catalog<Entries[keyof Entries], Entries>,
	keys: Keys,
): CatalogSelection<Entries[keyof Entries], Pick<Entries, Keys[number]>> {
	return catalog.select(source, keys);
}

/** Compose problem definitions, catalogs, selections, and nested arrays. */
export function compose<Entry extends ProblemDefinition>(
	...inputs: readonly DefinitionInput<Entry>[]
): readonly Entry[] {
	return catalog.compose(...inputs);
}

/**
 * Create a logical [body, status, headers] result for one expected failure.
 * Extensions cannot overwrite standard fields. The cause is retained in private
 * metadata rather than serialized into the body; callers still own redacting
 * detail, instance and extension values before exposing them publicly.
 * An extension schema is checked separately by validateExtensions().
 */
export function create<
	Definition extends ProblemDefinition,
	Extensions extends Readonly<Record<string, unknown>> = Readonly<Record<string, never>>,
>(
	definition: Definition,
	options: CreateProblemOptions<Extensions> = {},
): ProblemResult<Definition, ProblemBody<Definition> & Extensions> {
	record.assert(options, 'Problem occurrence options');
	if (options.detail !== undefined && typeof options.detail !== 'string') {
		throw new TypeError('Problem detail must be a string.');
	}
	if (options.instance !== undefined && typeof options.instance !== 'string') {
		throw new TypeError('Problem instance must be a string.');
	}
	const extensions = snapshotOccurrenceExtensions(options.extensions);
	for (const key of record.keys(extensions)) {
		if (Object.hasOwn(CANONICAL_MEMBERS, key)) {
			throw new TypeError(`Problem extension ${JSON.stringify(key)} overwrites an RFC 9457 member.`);
		}
	}

	const body = Object.freeze({
		type: definition.type,
		title: definition.title,
		status: definition.status,
		...(options.detail !== undefined ? { detail: options.detail } : {}),
		...(options.instance !== undefined ? { instance: options.instance } : {}),
		...extensions,
	}) as ProblemBody<Definition> & Extensions;

	const headers = mergeHeaders(
		{ 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store' },
		options.headers,
	);

	const tuple = problemTuple<Definition, ProblemBody<Definition> & Extensions>(body, definition.status, headers);
	problemResultMetadata.set(
		tuple,
		Object.freeze({
			definition,
			...(options.cause !== undefined ? { cause: options.cause } : {}),
		}),
	);
	return tuple;
}

/** Construct one frozen logical problem tuple without widening its element types to an array union. */
function problemTuple<Definition extends ProblemDefinition, Body extends ProblemBody<Definition>>(
	body: Body,
	status: Definition['status'],
	headers: ProblemHeaders,
): ProblemResult<Definition, Body> {
	return Object.freeze([body, status, headers] as const);
}

/** Return whether a value is any problem result or belongs to one definition/input. */
export function is(value: unknown): value is ProblemResult;
/** Return whether a value belongs to one exact problem definition. */
export function is<Definition extends ProblemDefinition>(
	value: unknown,
	definition: Definition,
): value is ProblemResult<Definition>;
/** Return whether a value belongs to any problem in a composed definition input. */
export function is<Entry extends ProblemDefinition>(
	value: unknown,
	input: DefinitionInput<Entry>,
): value is ProblemResult<Entry>;
/** Narrow a value to a problem result and optionally one exact declared universe. */
export function is(value: unknown, input?: DefinitionInput<ProblemDefinition>): value is ProblemResult {
	if (!Array.isArray(value) || !problemResultMetadata.has(value)) return false;
	if (input === undefined) return true;
	const definition = problemResultMetadata.get(value)?.definition;
	if (definition === undefined) return false;
	return catalog.values(input).includes(definition);
}

/** Return the exact imported definition retained by a problem tuple. */
export function definitionOf<Definition extends ProblemDefinition>(value: ProblemResult<Definition>): Definition {
	if (!is(value)) throw new TypeError('Value is not a problem result.');
	const metadata = problemResultMetadata.get(value);
	if (metadata === undefined) throw new TypeError('Problem result metadata is unavailable.');
	return metadata.definition as Definition;
}

/** Return the internal cause retained by a problem tuple, when present. */
export function causeOf(value: ProblemResult): unknown {
	if (!is(value)) throw new TypeError('Value is not a problem result.');
	return problemResultMetadata.get(value)?.cause;
}

/** Exhaustively branch by direct definition identity using catalog keys. */
export function match<
	Entry extends ProblemDefinition,
	const Entries extends Readonly<Record<PropertyKey, Entry>>,
	Result,
>(
	value: ProblemResult<Entry>,
	universe: Catalog<Entry, Entries> | CatalogSelection<Entry, Entries>,
	handlers: { readonly [Key in keyof Entries]: (value: ProblemResult<Entries[Key]>) => Result },
): Result;
/** Branch through partial handlers with one required fallback. */
export function match<
	Entry extends ProblemDefinition,
	const Entries extends Readonly<Record<PropertyKey, Entry>>,
	Result,
>(
	value: ProblemResult<Entry>,
	universe: Catalog<Entry, Entries> | CatalogSelection<Entry, Entries>,
	handlers: Partial<{ readonly [Key in keyof Entries]: (value: ProblemResult<Entries[Key]>) => Result }>,
	options: { readonly otherwise: (value: ProblemResult<Entry>) => Result },
): Result;
/** Dispatch a problem result through exhaustive or fallback handlers. */
export function match(
	value: ProblemResult,
	universe: Catalog<ProblemDefinition> | CatalogSelection<ProblemDefinition>,
	handlers: Readonly<Record<PropertyKey, ((value: ProblemResult) => unknown) | undefined>>,
	options?: { readonly otherwise: (value: ProblemResult) => unknown },
): unknown {
	const definition = definitionOf(value);
	const metadata = catalog.metadata(universe);
	const key = metadata.keyByEntry.get(definition);
	if (key === undefined) {
		throw new TypeError(`Problem ${JSON.stringify(definition.id)} is outside the supplied universe.`);
	}
	const handler = handlers[key];
	if (handler) return handler(value);
	if (options) return options.otherwise(value);
	throw new TypeError(`Problem handler ${JSON.stringify(key)} is missing.`);
}

/** Exhaustively translate one problem universe into problem results. */
export function map<
	Entry extends ProblemDefinition,
	const Entries extends Readonly<Record<PropertyKey, Entry>>,
	Result extends ProblemResult,
>(
	value: ProblemResult<Entry>,
	universe: Catalog<Entry, Entries> | CatalogSelection<Entry, Entries>,
	handlers: { readonly [Key in keyof Entries]: (value: ProblemResult<Entries[Key]>) => Result },
): Result {
	return match(value, universe, handlers);
}

/** Validate definition extension values against the optional Standard Schema contract. */
export async function validateExtensions<Definition extends ProblemDefinition>(
	definition: Definition,
	value: unknown,
): Promise<readonly StandardSchemaV1.Issue[]> {
	const schema = definition.extensions?.schema;
	if (!schema) return Object.freeze([]);
	const result = await schema['~standard'].validate(value);
	return Object.freeze(result.issues ? [...result.issues] : []);
}

/**
 * Check stable problem metadata before publishing its reusable definition.
 * IDs must use the package identifier grammar; type must be an absolute URI;
 * only error statuses are allowed. No native response or domain failure is made.
 *
 * @internal
 */
function assertDefinition(input: ProblemDefinitionInput<ProblemExtensionContract | undefined, ProblemStatus>): void {
	if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(input.id)) {
		throw new TypeError(`Invalid problem id ${JSON.stringify(input.id)}.`);
	}
	let type: URL;
	try {
		type = new URL(input.type);
	} catch {
		throw new TypeError(`Problem type ${JSON.stringify(input.type)} must be an absolute URI.`);
	}
	if (!type.protocol) throw new TypeError('Problem type must be absolute.');
	if (!Number.isInteger(input.status) || input.status < 400 || input.status > 599) {
		throw new TypeError(`Problem status ${input.status} must be an HTTP error status.`);
	}
	if (input.title.trim().length === 0) throw new TypeError('Problem title cannot be empty.');
	if (input.description.trim().length === 0) throw new TypeError('Problem description cannot be empty.');
}

export { problemCatalog as catalog };
export type {
	CreateProblemOptions,
	ProblemBody,
	ProblemDefinition,
	ProblemDefinitionInput,
	ProblemDocument,
	ProblemExample,
	ProblemExtensionContract,
	ProblemHeaders,
	ProblemProviderMetadata,
	ProblemResult,
	ProblemResultMetadata,
	ProblemRetryPolicy,
	ProblemSeverity,
	ProblemStatus,
} from './types.ts';

export { document } from './document.ts';
