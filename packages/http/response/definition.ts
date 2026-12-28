import type { StandardSchemaV1 } from '@standard-schema/spec';
import * as catalog from '@okikio/collection/catalog';
import type { Catalog, CatalogSelection, DefinitionInput } from '@okikio/collection/catalog';

import { headers, headerValues } from './headers.ts';
import type {
	HtmlBody,
	PaginationResponsePolicy,
	ResponseDefinition,
	ResponseDefinitionInput,
	ResponseDocument,
	ResponseMode,
	ResponseSchema,
	ResponseStatus,
} from './types.ts';

const defaultPaginationPolicy = Object.freeze({ links: 'both', totals: 'both' } satisfies PaginationResponsePolicy);

/** The html body schema. */
export const htmlBodySchema: Readonly<
	{
		'~standard': Readonly<
			{ version: 1; vendor: 'utils-http-response'; validate(value: unknown): StandardSchemaV1.Result<HtmlBody> }
		>;
	}
> = Object.freeze(
	{
		'~standard': Object.freeze({
			version: 1,
			vendor: 'utils-http-response',
			/**
			 * Accept supported HTML body containers without consuming their contents.
			 * Actual stream chunks are checked later when the native response reads them.
			 */
			validate(value: unknown): StandardSchemaV1.Result<HtmlBody> {
				const isHtml = typeof value === 'string' || value instanceof ReadableStream || isAsyncIterable(value);
				return isHtml
					? { value: value as HtmlBody }
					: { issues: [{ message: 'Expected an HTML string, byte stream, or async iterable.' }] };
			},
		}),
	} satisfies ResponseSchema<unknown, HtmlBody>,
);

/**
 * Declare the status, body mode and schema used to validate a response result.
 * This builds metadata, not a native Response and not a body reader. Body-mode
 * constraints reject here, before a handler can return an incompatible result.
 * Schema behavior is borrowed; freezing this declaration does not freeze it.
 */
export function define<
	const Schema extends ResponseSchema | undefined,
	const Status extends ResponseStatus,
	const Mode extends ResponseMode = 'body',
>(
	input: ResponseDefinitionInput<Schema, Status, Mode>,
): ResponseDefinition<Schema, Status, Mode> {
	assertDefinition(input);
	const mode = (input.mode ?? 'body') as Mode;
	return Object.freeze({
		kind: 'response',
		id: input.id,
		status: input.status,
		description: input.description,
		...(input.schema !== undefined ? { schema: input.schema } : {}),
		...(input.jsonSchema !== undefined ? { jsonSchema: input.jsonSchema } : {}),
		...(input.contentType !== undefined ? { contentType: input.contentType } : {}),
		...(input.headers !== undefined ? { headers: headers(input.headers) } : {}),
		...(input.examples
			? { examples: Object.freeze(input.examples.map((example) => Object.freeze({ ...example }))) }
			: {}),
		mode,
		envelope: input.envelope ?? (mode === 'page' ? 'data' : 'none'),
		timestamp: input.timestamp ?? false,
		...(mode === 'page'
			? { pagination: Object.freeze({ ...defaultPaginationPolicy, ...(input.pagination ?? {}) }) }
			: {}),
		...(input.filename !== undefined ? { filename: input.filename } : {}),
	});
}

/** Define a `200 OK` response. */
export function ok<const Schema extends ResponseSchema, const Mode extends ResponseMode = 'body'>(
	schema: Schema,
	options: Omit<ResponseDefinitionInput<Schema, 200, Mode>, 'id' | 'status' | 'schema'> & { readonly id?: string },
): ResponseDefinition<Schema, 200, Mode> {
	return define({ ...options, id: options.id ?? defaultId(200, options.description), status: 200, schema });
}

/** Define a `201 Created` response. */
export function created<const Schema extends ResponseSchema, const Mode extends ResponseMode = 'body'>(
	schema: Schema,
	options: Omit<ResponseDefinitionInput<Schema, 201, Mode>, 'id' | 'status' | 'schema'> & { readonly id?: string },
): ResponseDefinition<Schema, 201, Mode> {
	return define({ ...options, id: options.id ?? defaultId(201, options.description), status: 201, schema });
}

/** Define a `202 Accepted` response. */
export function accepted<const Schema extends ResponseSchema, const Mode extends ResponseMode = 'body'>(
	schema: Schema,
	options: Omit<ResponseDefinitionInput<Schema, 202, Mode>, 'id' | 'status' | 'schema'> & { readonly id?: string },
): ResponseDefinition<Schema, 202, Mode> {
	return define({ ...options, id: options.id ?? defaultId(202, options.description), status: 202, schema });
}

/** Define a bodyless `204 No Content` response. */
export function noContent(
	options: Omit<ResponseDefinitionInput<undefined, 204>, 'id' | 'status' | 'schema' | 'mode' | 'description'> & {
		readonly id?: string;
		readonly description?: string;
	} = {},
): ResponseDefinition<undefined, 204, 'empty'> {
	const description = options.description ?? 'No content.';
	return define({
		...options,
		id: options.id ?? defaultId(204, description),
		description,
		status: 204,
		mode: 'empty',
	}) as ResponseDefinition<undefined, 204, 'empty'>;
}

/** Define a bodyless `304 Not Modified` response for explicit conditional contracts. */
export function notModified(
	options: Omit<ResponseDefinitionInput<undefined, 304>, 'id' | 'status' | 'schema' | 'mode' | 'description'> & {
		readonly id?: string;
		readonly description?: string;
	} = {},
): ResponseDefinition<undefined, 304, 'empty'> {
	const description = options.description ?? 'Not modified.';
	return define({
		...options,
		id: options.id ?? defaultId(304, description),
		description,
		status: 304,
		mode: 'empty',
	}) as ResponseDefinition<undefined, 304, 'empty'>;
}

/** Define a `206 Partial Content` response whose body is produced by an artifact adapter. */
export function partialContent<const Schema extends ResponseSchema>(
	schema: Schema,
	options: Omit<ResponseDefinitionInput<Schema, 206, 'body'>, 'id' | 'status' | 'schema' | 'mode'> & {
		readonly id?: string;
	},
): ResponseDefinition<Schema, 206, 'body'> {
	return define({
		...options,
		id: options.id ?? defaultId(206, options.description),
		status: 206,
		schema,
		mode: 'body',
		contentType: options.contentType ?? 'application/octet-stream',
	});
}

/** Define an HTTP redirect response. */
export function redirect<const Status extends 300 | 301 | 302 | 303 | 307 | 308>(
	status: Status,
	options: Omit<ResponseDefinitionInput<undefined, Status>, 'id' | 'status' | 'schema' | 'mode'> & {
		readonly id?: string;
	},
): ResponseDefinition<undefined, Status, 'redirect'> {
	return define({ ...options, id: options.id ?? defaultId(status, options.description), status, mode: 'redirect' });
}

/** Resolve the declaration's media type for both documentation and native HTTP serialization. */
export function mediaType(definition: ResponseDefinition): string | undefined {
	const header = definition.headers === undefined ? undefined : headerValues(definition.headers, 'Content-Type')[0];
	if (header !== undefined) return header;
	if (definition.contentType !== undefined) return definition.contentType;
	if (definition.mode === 'empty' || definition.mode === 'redirect') return undefined;
	if (definition.mode === 'html') return 'text/html; charset=utf-8';
	if (definition.mode === 'stream' || definition.mode === 'download') return 'application/octet-stream';
	return 'application/json';
}

/**
 * Declare a 200 byte-stream response; this does not start or buffer its source.
 * The schema validates the body container, while the host owns cancellation and
 * the source owns producing valid chunks. Late failures terminate the body.
 */
export function stream<const Schema extends ResponseSchema>(
	schema: Schema,
	options: Omit<ResponseDefinitionInput<Schema, 200>, 'id' | 'status' | 'schema' | 'mode'> & { readonly id?: string },
): ResponseDefinition<Schema, 200, 'stream'> {
	return define({
		...options,
		id: options.id ?? defaultId(200, options.description),
		status: 200,
		schema,
		mode: 'stream',
	}) as ResponseDefinition<Schema, 200, 'stream'>;
}

/** Define a paginated collection response. */
export function paginated<const Schema extends ResponseSchema>(
	schema: Schema,
	options: Omit<ResponseDefinitionInput<Schema, 200>, 'id' | 'status' | 'schema' | 'mode'> & { readonly id?: string },
): ResponseDefinition<Schema, 200, 'page'> {
	return define({
		...options,
		id: options.id ?? defaultId(200, options.description),
		status: 200,
		schema,
		mode: 'page',
	}) as ResponseDefinition<Schema, 200, 'page'>;
}

/** Define a downloadable response. */
export function download<const Schema extends ResponseSchema>(
	schema: Schema,
	options: Omit<ResponseDefinitionInput<Schema, 200>, 'id' | 'status' | 'schema' | 'mode'> & { readonly id?: string },
): ResponseDefinition<Schema, 200, 'download'> {
	return define({
		...options,
		id: options.id ?? defaultId(200, options.description),
		status: 200,
		schema,
		mode: 'download',
	});
}

/** Define a small one-off HTML page without changing the Solid application renderer. */
export function html(
	options:
		& Omit<ResponseDefinitionInput<typeof htmlBodySchema, 200>, 'id' | 'status' | 'schema' | 'mode' | 'contentType'>
		& {
			readonly id?: string;
			readonly contentType?: string;
		},
): ResponseDefinition<typeof htmlBodySchema, 200, 'html'> {
	return define({
		...options,
		id: options.id ?? defaultId(200, options.description),
		status: 200,
		schema: htmlBodySchema,
		jsonSchema: Object.freeze({ type: 'string', description: 'HTML document or streamed HTML representation.' }),
		mode: 'html',
		contentType: options.contentType ?? 'text/html; charset=utf-8',
	}) as ResponseDefinition<typeof htmlBodySchema, 200, 'html'>;
}

/** Create a named immutable response catalog. */
export function responseCatalog<
	const Namespace extends string,
	const Entries extends Readonly<Record<PropertyKey, ResponseDefinition>>,
>(
	namespace: Namespace,
	entries: Entries,
): Catalog<Entries[keyof Entries], Entries> {
	return catalog.create(namespace, entries);
}

/** Select an immutable key-preserving response subset. */
export function select<
	const Entries extends Readonly<Record<PropertyKey, ResponseDefinition>>,
	const Keys extends readonly (keyof Entries & string)[],
>(
	source: Catalog<Entries[keyof Entries], Entries>,
	keys: Keys,
): CatalogSelection<Entries[Keys[number]], Pick<Entries, Keys[number]>> {
	return catalog.select(source, keys);
}

/** Compose response definitions, catalogs, selections, and nested arrays. */
export function compose<Entry extends ResponseDefinition>(
	...inputs: readonly DefinitionInput<Entry>[]
): readonly Entry[] {
	return catalog.compose(...inputs);
}

/** Create JSON-safe response documentation. */
export function document(input: DefinitionInput<ResponseDefinition>): readonly ResponseDocument[] {
	return Object.freeze(
		catalog.values(input).map((definition) =>
			Object.freeze({
				id: definition.id,
				status: definition.status,
				description: definition.description,
				...(definition.contentType !== undefined ? { contentType: definition.contentType } : {}),
				mode: definition.mode,
				envelope: definition.envelope,
				timestamp: definition.timestamp,
				...(definition.pagination !== undefined ? { pagination: definition.pagination } : {}),
				examples: definition.examples ?? Object.freeze([]),
				headers: definition.headers ?? Object.freeze({}),
				...(definition.filename !== undefined ? { filename: definition.filename } : {}),
			})
		),
	);
}

/**
 * Derive an identifier from the status and description when no ID was supplied.
 * Descriptions with no ASCII letters or digits need an explicit ID; the slug is
 * bounded to 80 characters and is not a uniqueness guarantee.
 *
 * @internal
 */
function defaultId(status: ResponseStatus, description: string): string {
	const slug = description.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(
		0,
		80,
	);
	if (slug.length === 0) {
		throw new TypeError(
			'Response description must contain an identifier-safe character or an explicit id must be supplied.',
		);
	}
	return `http:${status}:${slug}`;
}

/**
 * Reject combinations the response serializer cannot honor.
 * Bodyless statuses need empty mode; pagination needs its envelope; only a
 * download may carry a filename. These are declaration errors, not client input.
 *
 * @internal
 */
function assertDefinition(input: ResponseDefinitionInput<ResponseSchema | undefined, ResponseStatus>): void {
	if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(input.id)) {
		throw new TypeError(`Invalid response id ${JSON.stringify(input.id)}.`);
	}
	if (input.description.trim().length === 0) throw new TypeError('Response description cannot be empty.');
	const mode = input.mode ?? 'body';
	if (mode === 'empty' && input.schema !== undefined) {
		throw new TypeError('Empty responses cannot define a body schema.');
	}
	if (mode !== 'empty' && mode !== 'redirect' && input.schema === undefined) {
		throw new TypeError(`${mode} responses require a body schema.`);
	}
	if ([204, 205, 304].includes(input.status) && mode !== 'empty') {
		throw new TypeError(`HTTP ${input.status} responses must use empty mode.`);
	}
	if (mode === 'redirect' && ![300, 301, 302, 303, 307, 308].includes(input.status)) {
		throw new TypeError('Redirect responses require a supported redirect status.');
	}
	if (input.filename !== undefined && mode !== 'download') {
		throw new TypeError('Response filenames are only valid for download responses.');
	}
	if (input.pagination !== undefined && mode !== 'page') {
		throw new TypeError('Pagination presentation is only valid for paginated responses.');
	}
	if (mode === 'page' && input.envelope === 'none') {
		throw new TypeError('Paginated responses require the data envelope.');
	}
}

/**
 * Recognize an async-iterator container without advancing it.
 * Chunk validation and cancellation remain the later consumer's responsibility.
 *
 * @internal
 */
function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
	return typeof value === 'object' && value !== null && Symbol.asyncIterator in value;
}
