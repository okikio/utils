import * as streamReader from '@okikio/streams/reader';
import * as durationCore from '@okikio/duration';
import * as response from '@okikio/http/response';
import * as problem from '@okikio/http/problem';
import * as requestWire from '@okikio/http/request';
import { forward as forwardHeaders } from '@okikio/http/headers';
import { GatewayProblems } from './problems.ts';
import * as fault from '@okikio/result/fault';
import type { CompiledGatewayRoute, CreateGatewayOptions, PrepareGatewayRequestOptions } from './types.ts';

const removedRequestHeaders = Object.freeze(
	new Set([
		'connection',
		'proxy-connection',
		'keep-alive',
		'proxy-authenticate',
		'proxy-authorization',
		'te',
		'trailer',
		'transfer-encoding',
		'upgrade',
		'host',
		'x-real-ip',
		'x-request-id',
		'traceparent',
		'tracestate',
	]),
);

/** Construct forwarding metadata only from gateway-owned request state. */
function applyForwardingHeaders(headers: Headers, request: Pick<Request, 'url'>, clientIp: string | undefined): void {
	const url = new URL(request.url);
	headers.set('x-forwarded-host', url.host);
	headers.set('x-forwarded-proto', url.protocol.slice(0, -1));
	if (clientIp?.trim()) headers.set('x-forwarded-for', clientIp.trim());
}

/** Attach generic and host-selected request correlation headers to one gateway response. */
function correlated(value: Response, requestId: string, options: CreateGatewayOptions): Response {
	const headers = copyResponseHeaders(value.headers, true);
	applyCorrelationHeaders(headers, requestId, options);
	return new Response(value.body, { status: value.status, statusText: value.statusText, headers });
}

/** Apply trusted correlation after connection-nominated fields have been removed. */
function applyCorrelationHeaders(headers: Headers, requestId: string, options: CreateGatewayOptions): void {
	headers.set('x-request-id', requestId);
	if (options.metadataHeaders?.requestId !== undefined) headers.set(options.metadataHeaders.requestId, requestId);
}

/** Apply routing metadata only after client headers and adapter patches have been sanitized. */
function applyMetadataHeaders(
	headers: Headers,
	route: CompiledGatewayRoute,
	requestId: string,
	names: CreateGatewayOptions['metadataHeaders'],
): void {
	if (names?.requestId !== undefined) headers.set(names.requestId, requestId);
	if (names?.serviceId !== undefined) headers.set(names.serviceId, route.serviceId);
	if (names?.routeId !== undefined) headers.set(names.routeId, route.id);
}

/** Distinguish a body that exceeded the byte limit from a read failure. */
const tooLarge = Symbol('gateway-body-too-large');
/** Signal a failed body read independently of size enforcement. */
const invalidBody = Symbol('gateway-invalid-body');

/**
 * Validate transport length metadata, then buffer only routes with an explicit byte limit. Unbounded
 * routes retain the original stream and its backpressure instead of materializing the upload.
 */
async function boundedBody(
	request: Request,
	limit: number | undefined,
	signal: AbortSignal,
): Promise<ReadableStream<Uint8Array> | Uint8Array | undefined | typeof tooLarge | typeof invalidBody> {
	try {
		requestWire.parseContentLength(request.headers.get('content-length'));
	} catch (error) {
		if (
			error instanceof requestWire.RequestTransportError &&
			error.issues.some((issue) => issue.code === 'invalid-content-length')
		) return invalidBody;
		throw error;
	}
	if (request.body === null || request.method === 'GET' || request.method === 'HEAD') return undefined;
	// Preserve byte-for-byte streaming unless a policy explicitly requires a
	// bounded read. Raw webhooks and large uploads must not be collected by the
	// gateway merely because they pass through it.
	if (limit === undefined) return request.body;
	try {
		// Keep the current upload explicit when adding the gateway deadline.
		// An implicit Request-to-Request body transfer can reject the wrapper's
		// read on abort without forwarding cancellation to its original source.
		// readBody still owns prompt reader release and eventual source cleanup.
		const init: RequestInit & { duplex: 'half' } = { body: request.body, signal, duplex: 'half' };
		const bounded = new Request(request, init);
		return await requestWire.readBody(bounded, { maximumBodyBytes: limit });
	} catch (error) {
		if (!(error instanceof requestWire.RequestTransportError)) throw error;
		if (error.issues.some((issue) => issue.code === 'body-too-large')) return tooLarge;
		if (error.issues.some((issue) => issue.code === 'invalid-content-length')) return invalidBody;
		throw error;
	}
}

/**
 * Copy permitted forwarding fields, then apply the route's credential policy.
 * Request cookies and Authorization are stripped unless their policy allows them.
 * Gateway-owned trust metadata is removed before it can be reconstructed.
 *
 * @internal
 */
function sanitizedHeaders(input: Headers, route: CompiledGatewayRoute, options: CreateGatewayOptions): Headers {
	const output = sanitizedForwardHeaders(input, options);
	if (route.credentials.requestCookies === 'strip') output.delete('cookie');
	if (route.credentials.requestAuthorization !== 'preserve') output.delete('authorization');
	return output;
}

/** Remove caller-controlled transport and trust headers before a downstream hop is constructed. @internal */
function sanitizedForwardHeaders(input: Headers, options: PrepareGatewayRequestOptions): Headers {
	const output = forwardHeaders(input);
	// Headers iterators are live. Snapshot names so deletion cannot skip adjacent
	// reserved fields and allow a second client-controlled trust value through.
	for (const key of [...output.keys()]) {
		const normalized = key.toLowerCase();
		if (
			removedRequestHeaders.has(normalized) || trustedHeader(normalized, options) ||
			normalized === 'forwarded' || normalized.startsWith('x-forwarded-')
		) output.delete(key);
	}
	return output;
}

/** Return whether a client header is reserved for trusted gateway-owned adapter output. @internal */
function trustedHeader(name: string, options: PrepareGatewayRequestOptions): boolean {
	if (options.trustedRequestHeaders?.some((value) => value.toLowerCase() === name)) return true;
	if (options.trustedRequestHeaderPrefixes?.some((value) => name.startsWith(value.toLowerCase()))) return true;
	const metadata = options.metadataHeaders;
	return metadata?.requestId?.toLowerCase() === name;
}

/**
 * Apply trusted host adapter patches while rejecting hop-by-hop and forwarding metadata overrides.
 * Ordinary actor headers remain host authority, not caller input.
 */
function applyHeaders(headers: Headers, patch: Readonly<Record<string, string>> | undefined): void {
	if (!patch) return;
	for (const [key, value] of response.headerEntries(patch)) {
		const lower = key.toLowerCase();
		if (removedRequestHeaders.has(lower) || lower === 'forwarded' || lower.startsWith('x-forwarded-')) {
			throw new TypeError(`Trusted gateway patch cannot set ${JSON.stringify(key)}.`);
		}
		headers.set(key, value);
	}
}

/**
 * Apply upstream credential, cache and correlation policy with one header copy.
 *
 * Strip connection-nominated fields before adding gateway-owned policy values;
 * preserve separate cookies only when the route allows them. Generated problems
 * use correlation alone and must not inherit this upstream response policy.
 */
function forwardedResponse(
	value: Response,
	route: CompiledGatewayRoute,
	requestId: string,
	options: CreateGatewayOptions,
): Response {
	const headers = copyResponseHeaders(
		value.headers,
		route.credentials.responseCookies === 'preserve',
		value.body !== null,
	);
	if (route.cache.mode === 'no-store') {
		headers.set('Cache-Control', 'no-store');
		headers.set('Pragma', 'no-cache');
	}
	applyCorrelationHeaders(headers, requestId, options);
	return new Response(value.body, { status: value.status, statusText: value.statusText, headers });
}

/**
 * Inspect manual redirect responses without following them. Resolve relative locations against the
 * mounted origin, reject disallowed origins when configured, or replace a private origin with the
 * public request origin.
 */
function applyRedirectPolicy(
	value: Response,
	route: CompiledGatewayRoute,
	incoming: URL,
): Response | problem.ProblemResult {
	const location = value.headers.get('location');
	if (location === null || value.status < 300 || value.status > 399) return value;
	const resolved = new URL(location, route.origin);
	const allowed = new Set(route.redirects.allowedOrigins);
	if (
		route.redirects.mode === 'reject-cross-origin' && resolved.origin !== incoming.origin &&
		!allowed.has(resolved.origin)
	) {
		return problem.create(GatewayProblems.InvalidRedirect, {
			detail: 'The upstream redirect targets an unapproved origin.',
			instance: incoming.pathname,
		});
	}
	if (route.redirects.mode !== 'rewrite-origin' || resolved.origin !== new URL(route.origin).origin) return value;
	const rewritten = new URL(resolved.pathname + resolved.search + resolved.hash, incoming.origin);
	const headers = copyResponseHeaders(value.headers, true, value.body !== null);
	headers.set('Location', rewritten.href);
	return new Response(value.body, { status: value.status, statusText: value.statusText, headers });
}

/**
 * Remove hop-by-hop fields before applying response-cookie policy. Normalize gzip/br wire metadata for
 * native Fetch-decoded bodies; adapters for other encodings own their metadata contract.
 */
function copyResponseHeaders(input: Headers, includeCookies: boolean, upstreamBody = false): Headers {
	// Strip connection-nominated fields before credential policy; cookie preservation must not restore a removed hop field.
	const output = forwardHeaders(input);
	// Native Fetch in both supported runtimes decodes single gzip/br bodies while
	// retaining wire headers. Other codings differ between engines, so their
	// adapters must normalize metadata themselves. HEAD and empty wire bodies
	// retain representation metadata. Inspect before Connection can remove it.
	const encoding = input.get('content-encoding')?.trim().toLowerCase();
	if (upstreamBody && input.get('content-length')?.trim() !== '0' && (encoding === 'gzip' || encoding === 'br')) {
		output.delete('content-encoding');
		output.delete('content-length');
	}
	if (!includeCookies) output.delete('set-cookie');
	return output;
}

/**
 * Give response reads prompt cancellation while the reader owner retains late
 * source cleanup separately. The abort reason stays authoritative even when
 * the upstream cancel hook fails or never settles. Gateway currently exposes
 * no public API for callers to join that late cleanup outcome.
 */
function abortableResponse(value: Response, signal: AbortSignal): Response {
	if (value.body === null) return value;
	// Subscribe below rather than passing signal to open(): an already-expired
	// deadline still returns a 504 Response, with an aborted body, to the host.
	const owner = streamReader.open(value.body);
	let stopped = false;
	let controller: ReadableStreamDefaultController<Uint8Array>;
	const release = (): void => signal.removeEventListener('abort', abort);
	const abort = (): void => {
		if (stopped) return;
		stopped = true;
		release();
		// close releases the lock now. Its non-rejecting cleanup promise keeps
		// a late failure as data; do not await the source before rejecting reads.
		void owner.close(signal.reason);
		controller.error(signal.reason);
	};
	const body = new ReadableStream<Uint8Array>({
		start(value) {
			controller = value;
			signal.addEventListener('abort', abort, { once: true });
			if (signal.aborted) abort();
		},
		async pull(value) {
			try {
				const next = await owner.read();
				if (stopped) return;
				if (!next.done) value.enqueue(next.value);
				else {
					stopped = true;
					release();
					value.close();
				}
			} catch (error) {
				if (stopped) return;
				stopped = true;
				release();
				value.error(error);
			}
		},
		async cancel(reason) {
			stopped = true;
			release();
			// An explicit consumer cancel joins cleanup; signal abort above does
			// not. Both paths still share the reader owner's single cancellation.
			const outcome = await owner.close(reason);
			if (outcome.status === 'failed') throw outcome.error;
		},
	}, { highWaterMark: 0 });
	return new Response(body, { status: value.status, statusText: value.statusText, headers: value.headers });
}

/**
 * Report the declared request size when available. For streaming uploads this is transport metadata,
 * not a count of bytes already forwarded.
 */
function contentLength(request: Request): Readonly<{ readonly requestBytes: number }> | Record<never, never> {
	const value = requestWire.parseContentLength(request.headers.get('content-length'));
	return value === undefined ? Object.freeze({}) : Object.freeze({ requestBytes: value });
}

/**
 * Clamp an elapsed duration to the native timer range. Values beyond 2,147,483,647 milliseconds fire
 * at that cap; this implementation does not schedule successive slices for longer deadlines.
 */
function timerMilliseconds(value: Temporal.Duration): number {
	return Math.max(1, Math.min(2_147_483_647, durationCore.elapsed(value)));
}

/** Normalize JavaScript's unrestricted thrown values before exposing them to host callbacks. */
function normalizeError(reason: unknown): Error {
	return reason instanceof Error ? reason : new Error(fault.message(reason), { cause: reason });
}
export {
	abortableResponse,
	applyForwardingHeaders,
	applyHeaders,
	applyMetadataHeaders,
	applyRedirectPolicy,
	boundedBody,
	contentLength,
	correlated,
	forwardedResponse,
	invalidBody,
	normalizeError,
	sanitizedForwardHeaders,
	sanitizedHeaders,
	timerMilliseconds,
	tooLarge,
};
