import { temporal } from '@okikio/duration/temporal';
import * as recordCore from '@okikio/collection/record';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import { headers as normalizeHeaders, mergeHeaders } from './headers.ts';
import type {
	CreateResponseOptions,
	FinalizedResponseResult,
	FinalizeResponseOptions,
	PaginationLinks,
	PaginationMetadata,
	PaginationParameters,
	PreparedResponseBody,
	ResponseBody,
	ResponseDefinition,
	ResponseHeaders,
	ResponseResult,
	ResponseResultMetadata,
	SuccessEnvelope,
} from './types.ts';
import {
	asPageWindow,
	instantString,
	linkHeader,
	pageLinks,
	pageMetadata,
	paginationHeaders,
	paginationParameters,
} from './pagination.ts';

/**
 * Keep the exact declaration beside each result without adding private fields to
 * its public tuple. A matching status or body shape cannot establish which
 * response the handler selected. Weak keys also let completed results be collected.
 */
const responseResultMetadata = new WeakMap<ReadonlyArray<unknown>, ResponseResultMetadata>();
type NormalizedCreateOptions = Readonly<
	Omit<CreateResponseOptions, 'headers' | 'location' | 'url'> & {
		readonly headers?: ResponseHeaders;
		readonly location?: string;
		readonly url?: string;
	}
>;
/** The body that `create()` accepts for a definition: `null` for empty and redirect responses. */
export type CreatedResponseBody<Definition extends ResponseDefinition> = Definition['mode'] extends 'empty' | 'redirect'
	? null
	: Exclude<ResponseBody<Definition>, undefined>;

/** Default query parameter names used for pagination links. */
export const defaultParameters = Object.freeze(
	{
		cursor: 'cursor',
		limit: 'limit',
		offset: 'offset',
		page: 'page',
		perPage: 'per_page',
	} satisfies PaginationParameters,
);

/**
 * Associate [body, status, headers] with its exact response declaration.
 * This does not validate or serialize the body. prepare() validates it;
 * finalize() adds request-dependent links and optional metadata. Adapters can
 * call materialize() for both stages before creating the native Response.
 */
export function create<Definition extends ResponseDefinition>(
	definition: Definition,
	body: ResponseBody<Definition>,
	options: CreateResponseOptions = {},
): ResponseResult<Definition, CreatedResponseBody<Definition>> {
	const normalizedOptions = normalizeCreateOptions(options);
	const baseHeaders = mergeHeaders(definition.headers, normalizedOptions.headers);
	const additional: Record<string, string> = Object.create(null);
	if (normalizedOptions.location !== undefined) additional.Location = normalizedOptions.location;
	if (definition.mode === 'redirect' && additional.Location === undefined && !hasHeader(baseHeaders, 'Location')) {
		throw new TypeError(`Redirect response ${JSON.stringify(definition.id)} requires a Location header.`);
	}
	if (definition.contentType !== undefined && !hasHeader(baseHeaders, 'Content-Type')) {
		additional['Content-Type'] = definition.contentType;
	}
	const filename = normalizedOptions.filename ?? definition.filename;
	if (filename !== undefined && !hasHeader(baseHeaders, 'Content-Disposition')) {
		additional['Content-Disposition'] = `attachment; filename="${escapeFilename(filename)}"`;
	}
	// `ResponseDefinition` is not a discriminated union over `mode`, so TypeScript
	// cannot derive the conditional body type from this runtime check. Keep the
	// assertion at this one construction seam rather than widening every caller.
	const omitBody = definition.mode === 'empty' || definition.mode === 'redirect';
	const resolvedBody = (omitBody ? null : body) as CreatedResponseBody<Definition>;
	const tuple = responseTuple<Definition, CreatedResponseBody<Definition>>(
		resolvedBody,
		definition.status,
		mergeHeaders(baseHeaders, additional),
	);
	responseResultMetadata.set(tuple, Object.freeze({ definition, options: normalizedOptions }));
	return tuple;
}

/**
 * Validate handler input once and retain the actual transformed wire representation.
 * Codecs explicitly encode application values; ordinary schemas parse their declared input.
 * The logical input tuple stays unchanged, and page item issues retain their index paths.
 */
export async function prepare<Definition extends ResponseDefinition>(
	result: ResponseResult<Definition>,
): Promise<ResponseResult<Definition, PreparedResponseBody<Definition>>> {
	const definition = definitionOf(result);
	if (definition.schema === undefined || definition.mode === 'empty' || definition.mode === 'redirect') {
		return clone(result, result[0], result[2], metadataOf(result).options) as ResponseResult<
			Definition,
			PreparedResponseBody<Definition>
		>;
	}
	const contract = definition.schema;
	// A codec writes application values into wire values; an ordinary schema
	// parses the authored input. Keep those directions explicit at this boundary.
	const convert = (value: unknown): Promise<unknown> =>
		codec.is(contract) ? codec.write(contract, value) : schema.parse(contract, value);
	let body: unknown;
	if (definition.mode === 'page') {
		const page = asPageWindow(result[0]);
		const items: unknown[] = [];
		const issues: import('@standard-schema/spec').StandardSchemaV1.Issue[] = [];
		for (let index = 0; index < page.items.length; index++) {
			try {
				items.push(await convert(page.items[index]));
			} catch (error) {
				if (!(error instanceof schema.SchemaValidationError)) throw error;
				issues.push(...schema.prefixIssues(error.issues, 'items', index));
			}
		}
		if (issues.length > 0) throw new schema.SchemaValidationError(issues);
		body = Object.freeze({ ...page, items: Object.freeze(items) });
	} else body = await convert(result[0]);
	return clone(result, body, result[2], metadataOf(result).options) as ResponseResult<
		Definition,
		PreparedResponseBody<Definition>
	>;
}

/** Validate and finalize a logical response for a standalone HTTP adapter. */
export async function materialize<Definition extends ResponseDefinition>(
	result: ResponseResult<Definition>,
	options: FinalizeResponseOptions = {},
): Promise<FinalizedResponseResult<Definition>> {
	return finalize(await prepare(result), options);
}

/**
 * Finalize one logical result with request-aware transport metadata.
 *
 * Handlers call {@link create} before a public request URL, current time, or
 * adapter-specific pagination parameter names necessarily exist. The server
 * adapter calls `finalize` exactly once after handler/result validation to:
 *
 * - generate pagination links from the current or explicitly supplied URL;
 * - preserve non-pagination query parameters and fragments;
 * - emit configured Link/count headers and body metadata;
 * - create optional data envelopes and timestamps.
 *
 * This function still returns a transport-neutral finalized value. The selected
 * server adapter owns the subsequent conversion to a native `Response`,
 * including prepared middleware headers and repeated Set-Cookie fields.
 */
export function finalize<Definition extends ResponseDefinition>(
	result: ResponseResult<Definition, unknown>,
	options: FinalizeResponseOptions = {},
): FinalizedResponseResult<Definition> {
	const normalizedOptions = finalizeOptions(options);
	const metadata = metadataOf(result);
	const definition = metadata.definition;
	let body: unknown = result[0];
	let resolvedHeaders = result[2];
	let links: PaginationLinks | undefined;
	let pagination: PaginationMetadata | undefined;
	if (definition.mode === 'page') {
		const page = asPageWindow(body);
		const baseUrl = metadata.options.url ?? normalizedOptions.url;
		const policy = definition.pagination!;
		links = baseUrl === undefined ? Object.freeze({}) : pageLinks(page, baseUrl, {
			...defaultParameters,
			...(normalizedOptions.pagination ?? {}),
		}, metadata.options.link);
		pagination = pageMetadata(page, policy.totals === 'body' || policy.totals === 'both');
		if ((policy.links === 'header' || policy.links === 'both') && Object.keys(links).length > 0) {
			resolvedHeaders = mergeHeaders(resolvedHeaders, { Link: linkHeader(links) });
		}
		if (policy.totals === 'headers' || policy.totals === 'both') {
			resolvedHeaders = mergeHeaders(resolvedHeaders, paginationHeaders(page, pagination));
		}
		body = page.items;
	}
	const generatedMeta = buildMeta(definition.timestamp, metadata.options.meta, pagination, normalizedOptions.now);
	const shouldEnvelope = definition.envelope === 'data' || generatedMeta !== undefined || definition.mode === 'page';
	if (shouldEnvelope && definition.mode !== 'empty' && definition.mode !== 'redirect') {
		const includeLinks = definition.mode === 'page' &&
			(definition.pagination!.links === 'body' || definition.pagination!.links === 'both') &&
			links !== undefined && Object.keys(links).length > 0;
		const envelope = Object.freeze(
			{
				data: body,
				...(generatedMeta !== undefined ? { meta: generatedMeta } : {}),
				...(includeLinks ? { links } : {}),
			} satisfies SuccessEnvelope,
		);
		body = envelope;
	}
	return Object.freeze({ definition, body, status: result[1], headers: resolvedHeaders });
}

/** Return a copy of a logical result with occurrence headers merged in. */
export function withHeaders<Definition extends ResponseDefinition, Body>(
	result: ResponseResult<Definition, Body>,
	headers: import('./headers.ts').HeaderInput,
): ResponseResult<Definition, Body> {
	if (!is(result)) throw new TypeError('Value is not a response result.');
	return clone(result, result[0], mergeHeaders(result[2], headers), metadataOf(result).options);
}

/** Return a copy whose final body contains merged metadata in a data envelope. */
export function withMeta<Definition extends ResponseDefinition, Body>(
	result: ResponseResult<Definition, Body>,
	meta: Readonly<Record<string, unknown>>,
): ResponseResult<Definition, Body> {
	if (!is(result)) throw new TypeError('Value is not a response result.');
	recordCore.assert(meta, 'response metadata');
	const current = metadataOf(result);
	return clone(
		result,
		result[0],
		result[2],
		Object.freeze({
			...current.options,
			meta: mergeMeta(current.options.meta, meta),
		}),
	);
}

/** Return whether a value is a response tuple created by this package. */
export function is(value: unknown): value is ResponseResult {
	return Array.isArray(value) && responseResultMetadata.has(value);
}

/** Return the exact imported definition retained by a response tuple. */
export function definitionOf<Definition extends ResponseDefinition>(value: ResponseResult<Definition>): Definition {
	return metadataOf(value).definition;
}

/**
 * Merge custom metadata with authoritative pagination and optional timestamp.
 * Generated fields replace custom fields of the same name. Read the clock only
 * when the declaration enables a timestamp.
 *
 * @internal
 */
function buildMeta(
	timestamp: boolean,
	custom: Readonly<Record<string, unknown>> | undefined,
	pagination: PaginationMetadata | undefined,
	now: FinalizeResponseOptions['now'],
): Readonly<Record<string, unknown>> | undefined {
	if (!timestamp && custom === undefined && pagination === undefined) return undefined;
	return Object.freeze({
		...(custom ?? {}),
		...(pagination !== undefined ? { pagination } : {}),
		...(timestamp ? { timestamp: instantString(now?.() ?? temporal.Now.instant(), 'Response timestamp') } : {}),
	});
}

/**
 * Copy an absolute URL or resolve a relative URL against a temporary origin.
 * Remember relative input so formatting removes that placeholder origin later.
 *
 * @internal
 */
export function parseBaseUrl(value: string | URL): { readonly url: URL; readonly relative: boolean } {
	if (value instanceof URL) return { url: new URL(value), relative: false };
	if (typeof value !== 'string') throw new TypeError('Pagination base URL must be a string or URL.');
	const relative = !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value);
	return { url: new URL(value, 'https://service.invalid'), relative };
}

/**
 * Remove the temporary origin for relative links while retaining query and fragment.
 *
 * @internal
 */
export function formatUrl(value: string, relative: boolean): string {
	const url = new URL(value);
	return relative ? `${url.pathname}${url.search}${url.hash}` : url.href;
}

/**
 * Compare record field names without case sensitivity.
 *
 * @internal
 */
function hasHeader(headers: ResponseHeaders, name: string): boolean {
	const lower = name.toLowerCase();
	return Object.keys(headers).some((candidate) => candidate.toLowerCase() === lower);
}

/**
 * Reject NUL and line breaks before a Location value enters the header record.
 *
 * @internal
 */
function safeHeaderValue(value: string, name: string): string {
	if (/\0|\r|\n/.test(value)) throw new TypeError(`${name} contains a forbidden control character.`);
	return value;
}

/**
 * Escape quoting characters and remove line breaks for a quoted filename.
 * This is not filesystem path sanitization; use attachmentDisposition() for
 * a standalone Content-Disposition field with path-component handling.
 *
 * @internal
 */
function escapeFilename(value: string): string {
	return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll(/[\r\n]/g, '');
}

/**
 * Validate and snapshot response-creation options before any option field is consumed.
 *
 * Native `Headers`/`URL` instances are converted to immutable logical values so later
 * caller mutation cannot change the response after `create()` returns.
 *
 * @internal
 */
function normalizeCreateOptions(options: CreateResponseOptions): NormalizedCreateOptions {
	recordCore.assert(options, 'response create options');
	assertKnownKeys(options, ['headers', 'location', 'filename', 'url', 'link', 'meta'], 'response create options');
	if (options.link !== undefined && typeof options.link !== 'function') {
		throw new TypeError('Response link builder must be a function when provided.');
	}
	if (options.url !== undefined && typeof options.url !== 'string' && !(options.url instanceof URL)) {
		throw new TypeError('Response url must be a string or URL when provided.');
	}
	if (options.location !== undefined && typeof options.location !== 'string' && !(options.location instanceof URL)) {
		throw new TypeError('Response location must be a string or URL when provided.');
	}
	if (options.filename !== undefined && typeof options.filename !== 'string') {
		throw new TypeError('Response filename must be a string when provided.');
	}
	const headers = options.headers === undefined ? undefined : normalizeHeaders(options.headers);
	const location = options.location === undefined
		? undefined
		: safeHeaderValue(options.location instanceof URL ? options.location.href : options.location, 'Location');
	let meta: Readonly<Record<string, unknown>> | undefined;
	if (options.meta !== undefined) {
		recordCore.assert(options.meta, 'response metadata');
		meta = recordCore.snapshot(options.meta, 'response metadata');
	}
	return Object.freeze({
		...(headers === undefined ? {} : { headers }),
		...(location === undefined ? {} : { location }),
		...(options.filename === undefined ? {} : { filename: options.filename }),
		...(options.url === undefined ? {} : { url: options.url instanceof URL ? options.url.href : options.url }),
		...(options.link === undefined ? {} : { link: options.link }),
		...(meta === undefined ? {} : { meta }),
	});
}

/** Validate and snapshot request-aware response finalization options. @internal */
function finalizeOptions(options: FinalizeResponseOptions): FinalizeResponseOptions {
	recordCore.assert(options, 'response finalize options');
	assertKnownKeys(options, ['url', 'pagination', 'now'], 'response finalize options');
	if (options.url !== undefined && typeof options.url !== 'string' && !(options.url instanceof URL)) {
		throw new TypeError('Finalize url must be a string or URL when provided.');
	}
	if (options.now !== undefined && typeof options.now !== 'function') {
		throw new TypeError('Finalize now must be a function when provided.');
	}
	const pagination = options.pagination === undefined ? undefined : paginationParameters(options.pagination);
	return Object.freeze({
		...(options.url === undefined ? {} : { url: options.url instanceof URL ? options.url.href : options.url }),
		...(pagination === undefined ? {} : { pagination }),
		...(options.now === undefined ? {} : { now: options.now }),
	});
}

/** Merge response metadata records without invoking accessor-backed fields. @internal */
function mergeMeta(
	base: Readonly<Record<string, unknown>> | undefined,
	additional: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
	const target: Record<string, unknown> = Object.create(null);
	for (const source of [base, additional]) {
		if (source === undefined) continue;
		recordCore.assert(source, 'response metadata');
		for (const [key, value] of recordCore.entries(source, 'response metadata')) target[key] = value;
	}
	return Object.freeze(target);
}

/** Reject unknown option keys so misspelled runtime policy cannot be silently ignored. @internal */
function assertKnownKeys(
	value: Readonly<Record<string, unknown>>,
	allowed: readonly string[],
	name: string,
): void {
	const accepted = new Set(allowed);
	for (const key of Object.keys(value)) {
		if (!accepted.has(key)) throw new TypeError(`${name} contains unknown property ${JSON.stringify(key)}.`);
	}
}

/**
 * Read definition identity and creation options from this package's private tuple registry.
 * An array with the same visible elements is not a registered response result.
 *
 * @internal
 */
function metadataOf<Definition extends ResponseDefinition>(
	value: ResponseResult<Definition>,
): ResponseResultMetadata<Definition> {
	if (!is(value)) throw new TypeError('Value is not a response result.');
	const metadata = responseResultMetadata.get(value);
	if (metadata === undefined) throw new TypeError('Response result metadata is unavailable.');
	return metadata as ResponseResultMetadata<Definition>;
}

/**
 * Create a new tuple with the same declaration identity and fresh option snapshot.
 * Enrichment leaves the original handler result unchanged.
 *
 * @internal
 */
function clone<Definition extends ResponseDefinition, Body>(
	original: ResponseResult<Definition>,
	body: Body,
	headers: ResponseHeaders,
	options: CreateResponseOptions,
): ResponseResult<Definition, Body> {
	const metadata = metadataOf(original);
	const tuple = responseTuple<Definition, Body>(body, original[1], headers);
	responseResultMetadata.set(
		tuple,
		Object.freeze({ definition: metadata.definition, options: normalizeCreateOptions(options) }),
	);
	return tuple;
}

/** Construct one frozen logical response tuple without widening its element types to an array union. */
function responseTuple<Definition extends ResponseDefinition, Body>(
	body: Body,
	status: Definition['status'],
	headers: ResponseHeaders,
): ResponseResult<Definition, Body> {
	return Object.freeze([body, status, headers] as const);
}

export {
	asPageWindow,
	cleanPagination,
	cursorLinks,
	cursorUrl,
	instantString,
	linkHeader,
	offsetLinks,
	optionalCount,
	optionalCursor,
	optionalInstant,
	pageHeaders,
	pageItems,
	pageLinks,
	pageMetadata,
	paginationHeaders,
	paginationParameters,
	parameterName,
} from './pagination.ts';
