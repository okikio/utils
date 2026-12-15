/**
 * Build native Responses directly, for handlers that have no response definition.
 *
 * These helpers do not validate a body against a schema. Use a definition with
 * `create()` and `materialize()` when an answer is part of a declared contract.
 *
 * @module
 */
import { toHeaders } from './headers.ts';
import type { HeaderInput } from './headers.ts';

const empty: BodyOptions = Object.freeze({});

/** Status and headers to pass to the native response constructor. */
export interface BodyOptions extends Omit<ResponseInit, 'headers'> {
	/** Validated header input. Repeated fields may be supplied as separate name and value pairs. */
	readonly headers?: HeaderInput;
}

/** Response options accepted by `json()`. */
export interface JsonInit extends BodyOptions {
	/** Indentation passed to `JSON.stringify`. Omit it for compact output. */
	readonly space?: number | string;
}

/**
 * Create a Response with an explicit body.
 *
 * Unlike `new Response()`, header input may be any `HeaderInput`, including repeated
 * fields as an array of name/value pairs, and it is validated the same way as elsewhere
 * in this package.
 *
 * @example
 * ```ts
 * import * as response from '@okikio/http/response';
 * const value = response.body('Saved.', { status: 201, headers: { 'Content-Type': 'text/plain' } });
 * console.log(value.status, await value.text());
 * ```
 */
export function body(value: BodyInit | null, init: BodyOptions = empty): Response {
	return new Response(value, {
		status: init.status,
		statusText: init.statusText,
		headers: toHeaders(init.headers ?? {}),
	});
}

/**
 * Create a JSON Response. Content-Type defaults to `application/json; charset=utf-8`;
 * a Content-Type in `init.headers` is kept as given.
 *
 * @example
 * ```ts
 * import * as response from '@okikio/http/response';
 * const value = response.json({ id: 'asset-1' }, { status: 201 });
 * console.log(value.headers.get('content-type'), await value.text());
 * ```
 *
 * @throws {TypeError} When `JSON.stringify` cannot encode the value, such as a BigInt or a cycle,
 * or returns `undefined` for it, such as for a function.
 */
export function json(value: unknown, init: JsonInit = empty): Response {
	const text = JSON.stringify(value, null, init.space);
	if (text === undefined) throw new TypeError('JSON response value has no JSON representation.');
	const headers = toHeaders(init.headers ?? {});
	if (!headers.has('content-type')) headers.set('Content-Type', 'application/json; charset=utf-8');
	return new Response(text, { status: init.status, statusText: init.statusText, headers });
}

/**
 * Create a Response with the status of `value` and a replacement body.
 *
 * Use it after reading or cancelling an upstream body, for example to rewrite a proxied
 * answer. The default copies upstream headers and drops Content-Length because it
 * describes the old bytes. Supply replacement headers when changing the media type, content coding or validators.
 * Reading, cancelling and releasing the upstream body remain the caller's responsibility.
 *
 * @example
 * ```ts
 * import * as response from '@okikio/http/response';
 * const upstream = new Response('{"id":1}', { status: 202, headers: { 'X-Trace': 'abc' } });
 * const data = await upstream.json();
 * const value = response.withBody(upstream, JSON.stringify({ ...data, seen: true }));
 * console.log(value.status, value.headers.get('x-trace'), await value.text());
 * ```
 *
 * @throws {TypeError} When `value` is not a native Response.
 */
export function withBody(value: Response, body: BodyInit | null, headers?: HeaderInput): Response {
	if (!(value instanceof Response)) throw new TypeError('HTTP response must be a Response.');
	const outgoing = toHeaders(headers ?? value.headers);
	if (headers === undefined) outgoing.delete('content-length');
	return new Response(body, { status: value.status, statusText: value.statusText, headers: outgoing });
}
