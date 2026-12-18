/** Read a bounded request body and raw inputs, and shape streamed and paginated responses. @module */
import * as endpoint from '@okikio/server/endpoint';
import * as query from '@okikio/query';
import * as problem from '@okikio/http/problem';
import * as response from '@okikio/http/response';
import * as requestWire from '@okikio/http/request';
import type { EffectiveServiceOperation, ServiceRequestStatePatch, ServiceRequestValues } from './types.ts';

/**
 * Select the declared request source. JSON/form use bounded memoized parsers; raw forwards the Request itself.
 * Raw consumers own body reading policy unless a compiled body-limit policy already collected it.
 *
 * @internal
 */
export async function rawInput(
	source: 'param' | 'query' | 'header' | 'cookie' | 'json' | 'form' | 'raw',
	request: Request,
	routePath: string,
	options: requestWire.RequestParsingOptions,
): Promise<unknown> {
	switch (source) {
		case 'param':
			return requestWire.parseParameters(routePath, new URL(request.url).pathname, options);
		case 'query':
			return requestWire.parseQuery(new URL(request.url).search, options);
		case 'header':
			return requestWire.parseHeaders(request.headers, options);
		case 'cookie':
			return requestWire.parseCookies(request.headers.get('cookie'), options);
		case 'json':
			return await requestWire.parseJson(request, options);
		case 'form':
			return await requestWire.parseForm(request, options);
		case 'raw':
			return request;
	}
}

/**
 * Prefer an explicit Content-Type, then use the declared response media type or problem JSON default.
 *
 * @internal
 */
export function responseContentType(
	result: response.ResponseResult | problem.ProblemResult,
	headers: response.ResponseHeaders,
): string | undefined {
	const explicit = response.headerValues(headers, 'Content-Type')[0];
	if (explicit !== undefined) return explicit;
	if (problem.is(result)) return 'application/problem+json; charset=utf-8';
	return response.mediaType(response.definitionOf(result));
}

/**
 * Read link parameter names from the operation's declared Query input rather than inventing default spellings.
 *
 * @internal
 */
export function paginationParameters(
	operation: EffectiveServiceOperation,
	body: unknown,
): Partial<response.PaginationParameters> {
	const slot = operation.operation.inputs.query ?? operation.endpoint.inputs.query;
	if (!slot) return Object.freeze({});
	const schema = endpoint.schemaOf(slot);
	if (!query.is(schema)) return Object.freeze({});
	const pageKind = typeof body === 'object' && body !== null && 'kind' in body
		? (body as { readonly kind?: unknown }).kind
		: undefined;
	if (pageKind !== 'cursor' && pageKind !== 'offset') return Object.freeze({});
	return query.paginationParameters(schema, pageKind) ?? Object.freeze({});
}

/**
 * Recognize the async-iterator property used by the response adapter; consumption still invokes the source.
 *
 * @internal
 */
export function isAsyncIterable(value: unknown): value is AsyncIterable<string | Uint8Array> {
	return typeof value === 'object' && value !== null && Symbol.asyncIterator in value;
}

/**
 * Pull one iterator value per response demand and UTF-8 encode string chunks.
 * Response cancellation requests iterator.return; it cannot interrupt an iterator next that ignores cancellation.
 *
 * @internal
 */
export function streamFromAsync(iterable: AsyncIterable<string | Uint8Array>): ReadableStream<Uint8Array> {
	const iterator = iterable[Symbol.asyncIterator]();
	const encoder = new TextEncoder();
	return new ReadableStream<Uint8Array>({
		/**
		 * Pulls the next value only when the compiled service runtime is ready to accept it.
		 *
		 * @internal
		 */
		async pull(controller) {
			const { done, value } = await iterator.next();
			if (done) controller.close();
			else controller.enqueue(typeof value === 'string' ? encoder.encode(value) : value);
		},
		/**
		 * Closes the source iterator when the response stream is cancelled by the compiled service runtime.
		 *
		 * @internal
		 */
		async cancel(reason) {
			await iterator.return?.(reason);
		},
	});
}

/**
 * Check header names case-insensitively before adding a default media type.
 *
 * @internal
 */
export function hasHeader(headers: response.ResponseHeaders, name: string): boolean {
	const lower = name.toLowerCase();
	return Object.keys(headers).some((candidate) => candidate.toLowerCase() === lower);
}

/** Private sentinel that distinguishes the body-limit rejection from arbitrary handler errors. */
export const bodyTooLarge = Symbol('service-body-too-large');

/** Report a request body that cannot satisfy the endpoint contract. */
export const invalidBody = Symbol('service-invalid-body');

/**
 * Collect the actual body under the declared byte bound before middleware, then replay accepted bytes in a new Request.
 * Typed length/size failures become private sentinels; other transport failures still reject.
 *
 * @internal
 */
export async function boundedRequest(
	request: Request,
	limit: number,
): Promise<Request | typeof bodyTooLarge | typeof invalidBody> {
	let bytes: Uint8Array;
	try {
		bytes = await requestWire.readBody(request, { maximumBodyBytes: limit });
	} catch (error) {
		if (!(error instanceof requestWire.RequestTransportError)) throw error;
		if (error.issues.some((issue) => issue.code === 'body-too-large')) return bodyTooLarge;
		if (error.issues.some((issue) => issue.code === 'invalid-content-length')) return invalidBody;
		throw error;
	}
	const init: RequestInit & { readonly duplex: 'half' } = {
		method: request.method,
		headers: request.headers,
		body: new Uint8Array(bytes),
		redirect: request.redirect,
		signal: request.signal,
		duplex: 'half',
	};
	return new Request(request.url, init);
}

/**
 * Creates the empty request-value patch used before an adapter contributes values.
 *
 * TypeScript cannot prove that an empty object satisfies an optional mapped
 * type over an unresolved generic key set. The assertion is isolated here;
 * runtime construction contains no keys, so it cannot violate the request-value
 * contract.
 *
 * @internal
 */
export function emptyValuePatch<Values extends ServiceRequestValues>(): ServiceRequestStatePatch<Values> {
	return Object.freeze({}) as ServiceRequestStatePatch<Values>;
}
