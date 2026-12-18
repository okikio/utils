import { expect } from '@std/expect';
import { it } from 'node:test';
import {
	access,
	compose,
	correlation,
	cors,
	create,
	health,
	prettyJson,
	ready,
	requestId,
	route,
	timing,
	trailingSlash,
	withHeaders,
} from '../mod.ts';

/** Register the suite cors cases in the parent suite. */
export function registerCases() {
	it('snapshots CORS configuration and rejects accessor-backed lists without invoking them', async () => {
		let reads = 0;
		const methods: string[] = [];
		Object.defineProperty(methods, '0', {
			configurable: true,
			enumerable: true,
			get() {
				reads += 1;
				return 'GET';
			},
		});
		methods.length = 1;
		expect(() => cors({ allowMethods: methods })).toThrow(TypeError);
		expect(reads).toBe(0);

		const options = { allowMethods: ['GET'] };
		const middleware = cors(options);
		options.allowMethods.push('POST');
		const handler = compose(() => new Response('ok'), [middleware]);
		const response = await handler(
			new Request('http://localhost/api', {
				method: 'OPTIONS',
				headers: {
					Origin: 'https://app.example',
					'Access-Control-Request-Method': 'POST',
				},
			}),
		);
		expect(response.headers.get('access-control-allow-methods')).toBe('GET');
	});

	it('completes CORS preflight and reflects requested headers', async () => {
		const handler = compose(() => new Response('should not run'), [cors({ origin: ['https://app.example'] })]);
		const result = await handler(
			new Request('http://localhost/api', {
				method: 'OPTIONS',
				headers: {
					Origin: 'https://app.example',
					'Access-Control-Request-Method': 'POST',
					'Access-Control-Request-Headers': 'content-type, x-request-id',
				},
			}),
		);
		expect(result.status).toBe(204);
		expect(result.headers.get('access-control-allow-origin')).toBe('https://app.example');
		expect(result.headers.get('access-control-allow-headers')).toBe('content-type, x-request-id');
		expect(result.headers.get('vary')).toBe('Origin, Access-Control-Request-Headers');
	});

	it('rejects invalid credentialed wildcard and max-age CORS configuration', async () => {
		expect(() => cors({ origin: '*', credentials: true })).toThrow(TypeError);
		expect(() => cors({ maxAge: -1 })).toThrow(TypeError);
		const dynamic = cors({ credentials: true, origin: () => '*' });
		const handler = compose(() => new Response('ok'), [dynamic]);
		await expect(handler(
			new Request('http://localhost/', {
				headers: { Origin: 'https://app.example' },
			}),
		)).rejects.toThrow(TypeError);
	});

	it('merges Origin into an existing Vary field', async () => {
		const handler = compose(
			() => new Response('ok', { headers: { Vary: 'Accept-Encoding' } }),
			[cors({ origin: ['https://app.example'] })],
		);
		const result = await handler(new Request('http://localhost/api', { headers: { Origin: 'https://app.example' } }));
		expect(result.headers.get('vary')).toBe('Accept-Encoding, Origin');
	});

	it('propagates one request ID through a replaced POST request and response', async () => {
		const handler = compose(async (request) =>
			new Response(JSON.stringify({
				id: request.headers.get('x-request-id'),
				body: await request.text(),
			})), [requestId({ generate: () => 'request-123' })]);
		const result = await handler(new Request('http://localhost/echo', { method: 'POST', body: 'hello' }));
		expect(result.headers.get('x-request-id')).toBe('request-123');
		expect(await result.json()).toEqual({ id: 'request-123', body: 'hello' });
	});

	it('replaces untrusted inbound request IDs unless explicitly configured to trust them', async () => {
		const replaced = compose((request) => new Response(request.headers.get('x-request-id')), [
			requestId({ generate: () => 'gateway-owned' }),
		]);
		expect(
			await (await replaced(new Request('http://localhost/', { headers: { 'X-Request-ID': 'client-owned' } }))).text(),
		).toBe('gateway-owned');

		const trusted = compose((request) => new Response(request.headers.get('x-request-id')), [
			requestId({ trustIncoming: true, generate: () => 'gateway-owned' }),
		]);
		expect(
			await (await trusted(new Request('http://localhost/', { headers: { 'X-Request-ID': 'client-owned' } }))).text(),
		).toBe('client-owned');
	});

	it('validates caller-generated request IDs before forwarding them', async () => {
		const handler = compose((request) => new Response(request.headers.get('x-request-id')), [
			requestId({ generate: () => 'invalid id with spaces' }),
		]);
		const result = await handler(new Request('http://localhost/'));
		expect(await result.text()).toMatch(/^[0-9a-f-]{36}$/u);
	});

	it('establishes one memoized correlation value without selecting a tracing provider', async () => {
		let traceId: string | undefined;
		const handler = compose(() => new Response('ok'), [correlation({
			async observe(value) {
				traceId = value.traceId;
			},
		})]);
		const request = new Request('http://localhost/');
		await handler(request);
		expect(traceId).toMatch(/^[0-9a-f]{32}$/);
	});

	it('records total handler duration with Server-Timing', async () => {
		const handler = compose(() => new Response('ok'), [timing()]);
		const result = await handler(new Request('http://localhost/'));
		expect(result.headers.get('server-timing')).toContain('total;dur=');
	});

	it('pretty-prints JSON without consuming invalid JSON responses', async () => {
		const valid = compose(
			() => new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } }),
			[prettyJson()],
		);
		const formatted = await valid(new Request('http://localhost/?pretty'));
		expect(await formatted.text()).toBe('{\n  "ok": true\n}');

		const invalid = compose(
			() => new Response('{oops', { headers: { 'Content-Type': 'application/json' } }),
			[prettyJson({ force: true })],
		);
		const untouched = await invalid(new Request('http://localhost/'));
		expect(await untouched.text()).toBe('{oops');
	});

	it('redirects only a missing GET route to its canonical trailing-slash form', async () => {
		const app = create({
			routes: [route('GET', '/health', () => new Response('ok'))],
			middleware: [trailingSlash('trim')],
		});
		const redirect = await app.fetch(new Request('http://localhost/health/'));
		expect(redirect.status).toBe(301);
		expect(redirect.headers.get('location')).toBe('http://localhost/health');
		const missing = await app.fetch(new Request('http://localhost/missing/'));
		expect(missing.headers.get('location')).toBe('http://localhost/missing');
	});

	it('separates liveness from readiness', async () => {
		const clock = () => new Date('2026-08-19T22:00:05.000Z');
		const alive = health({ service: 'smoke', startedAt: Date.parse('2026-08-19T22:00:00.000Z'), now: clock });
		const waiting = ready(
			() => ({ ready: false, detail: 'database unavailable', checks: { database: false } }),
			{ service: 'smoke' },
		);
		const healthResponse = await alive(new Request('http://localhost/health'));
		const readyResponse = await waiting(new Request('http://localhost/ready'));
		expect(await healthResponse.json()).toEqual({
			status: 'ok',
			service: 'smoke',
			timestamp: '2026-08-19T22:00:05.000Z',
			uptimeMs: 5000,
		});
		expect(readyResponse.status).toBe(503);
		expect(await readyResponse.json()).toEqual({
			status: 'not-ready',
			service: 'smoke',
			detail: 'database unavailable',
			checks: { database: false },
		});
	});

	it('rejects invalid access observers at middleware creation', () => {
		expect(() => Reflect.apply(access, undefined, [undefined])).toThrow(TypeError);
	});

	it('validates and snapshots response header replacement input', async () => {
		let reads = 0;
		const set = Object.create(null) as Record<string, string>;
		Object.defineProperty(set, 'X-Test', {
			enumerable: true,
			get() {
				reads += 1;
				return 'bad';
			},
		});
		expect(() => withHeaders(new Response('ok'), set)).toThrow(TypeError);
		expect(reads).toBe(0);

		const remove: string[] = [];
		Object.defineProperty(remove, '0', {
			configurable: true,
			enumerable: true,
			get() {
				reads += 1;
				return 'X-Old';
			},
		});
		remove.length = 1;
		expect(() => withHeaders(new Response('ok'), {}, remove)).toThrow(TypeError);
		expect(reads).toBe(0);

		const result = withHeaders(
			new Response('ok', { headers: { 'X-Old': 'remove', 'X-Keep': 'yes' } }),
			[['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2'], ['X-New', 'value']],
			['X-Old'],
		);
		expect(result.headers.has('x-old')).toBe(false);
		expect(result.headers.get('x-keep')).toBe('yes');
		expect(result.headers.get('x-new')).toBe('value');
		const cookies = (result.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.();
		if (cookies !== undefined) expect(cookies).toEqual(['a=1', 'b=2']);
	});

	it('observes request completion without making the observer authoritative', async () => {
		const events: string[] = [];
		const handler = compose(() => new Response('ok'), [access((event) => {
			events.push(event.kind);
			throw new Error('observer failed');
		})]);
		const result = await handler(new Request('http://localhost/'));
		expect(result.status).toBe(200);
		expect(events).toEqual(['start', 'response']);
	});
}
