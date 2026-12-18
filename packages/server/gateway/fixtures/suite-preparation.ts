import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as service from '../../service/mod.ts';
import * as gateway from '../mod.ts';
import { adapters, compiledService, gatewayDefinition, Public, serviceDefinition } from './suite-fixture.ts';

/** Register the suite preparation cases in the parent suite. */
export function registerCases() {
	describe('gateway request preparation', () => {
		it('rebuilds transport trust metadata for host-owned continuation routes', async () => {
			const prepared = await gateway.prepare(
				new Request('https://app.example.invalid/start', {
					headers: {
						authorization: 'Bearer session',
						cookie: 'session=1',
						'clerk-secret-key': 'spoofed',
						'x-forwarded-for': '198.51.100.8',
						'x-real-ip': '203.0.113.9',
						'x-product-assertion': 'spoofed',
					},
				}),
				{
					requestId: () => 'request-1',
					clientIp: (request) => request.headers.get('x-real-ip') ?? undefined,
					metadataHeaders: { requestId: 'x-product-request-id' },
					trustedRequestHeaders: ['clerk-secret-key'],
					trustedRequestHeaderPrefixes: ['x-product-'],
				},
			);

			expect(prepared.requestId).toBe('request-1');
			expect(prepared.request.headers.get('authorization')).toBe('Bearer session');
			expect(prepared.request.headers.get('cookie')).toBe('session=1');
			expect(prepared.request.headers.get('clerk-secret-key')).toBeNull();
			expect(prepared.request.headers.get('x-product-assertion')).toBeNull();
			expect(prepared.request.headers.get('x-real-ip')).toBeNull();
			expect(prepared.request.headers.get('x-forwarded-for')).toBe('203.0.113.9');
			expect(prepared.request.headers.get('x-forwarded-host')).toBe('app.example.invalid');
			expect(prepared.request.headers.get('x-forwarded-proto')).toBe('https');
			expect(prepared.request.headers.get('x-request-id')).toBe('request-1');
			expect(prepared.request.headers.get('x-product-request-id')).toBe('request-1');
			expect(prepared.request.headers.get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
		});
	});

	describe('gateway compiler', () => {
		it('derives route ownership and security policy from imported service definitions', () => {
			const compiled = gateway.compile(gatewayDefinition());
			expect(compiled.routes[0]).toMatchObject({
				serviceId: 'test-service',
				endpointId: 'test.public',
				path: '/api/v1/items',
				origin: 'http://127.0.0.1:8787',
				credentials: {
					requestCookies: 'strip',
					requestAuthorization: 'strip',
					responseCookies: 'strip',
				},
				redirects: { mode: 'rewrite-origin' },
			});
			expect(compiled.manifest.routes[0]?.authentication).toEqual(['gateway.authentication']);
		});

		it('uses optional compiled service manifests only to detect definition drift', () => {
			const manifest = Object.freeze(
				{
					...compiledService.manifest,
					routes: Object.freeze(compiledService.manifest.routes.map((route) =>
						Object.freeze({
							...route,
							operationId: `${route.operationId}.stale`,
						})
					)),
				} satisfies service.ServiceManifest,
			);
			expect(() => gateway.compile(gatewayDefinition(), { services: [manifest] })).toThrow(
				gateway.GatewayCompilationError,
			);
		});

		it('rejects conflicting credential policies for one route', () => {
			const definition = gateway.define({
				id: 'conflict-gateway',
				services: [gateway.mount(serviceDefinition, { origin: 'http://127.0.0.1:8787' })],
				policies: [
					gateway.policy({ id: 'strip', endpoints: [Public], credentials: gateway.credentials() }),
					gateway.policy({
						id: 'preserve',
						endpoints: [Public],
						credentials: gateway.credentials({ requestCookies: 'preserve' }),
					}),
				],
			});
			expect(() => gateway.compile(definition, { services: [compiledService] })).toThrow(
				gateway.GatewayCompilationError,
			);
		});
	});

	describe('gateway request and response policy', () => {
		it('strips caller credentials, spoofable trust fields, and replaces trace context', async () => {
			const compiled = gateway.compile(
				gatewayDefinition({
					credentials: gateway.credentials({
						requestCookies: 'strip',
						requestAuthorization: 'strip-after-authentication',
						responseCookies: 'preserve',
					}),
				}),
				{ services: [compiledService] },
			);
			let forwarded: Request | undefined;
			const runtime = gateway.create(compiled, {
				requestId: () => 'request_1',
				clientIp: () => '203.0.113.9',
				trustedRequestHeaderPrefixes: ['x-trusted-'],
				adapters: adapters(),
				fetch: async (input, init) => {
					forwarded = input instanceof Request ? input : new Request(input, init);
					const headers = new Headers({ connection: 'close', 'x-upstream': 'kept' });
					headers.append('Set-Cookie', 'first=1; Path=/');
					headers.append('Set-Cookie', 'second=2; Path=/');
					return new Response('ok', { headers });
				},
			});
			const body = new Uint8Array([0, 1, 2, 3]);
			const result = await runtime.fetch(
				new Request('http://localhost/api/v1/items', {
					method: 'POST',
					headers: {
						'x-trusted-actor': 'spoofed',
						'x-forwarded-for': 'spoofed',
						'x-real-ip': 'spoofed-real-ip',
						Authorization: 'Bearer caller-secret',
						Cookie: 'session=caller-secret',
						traceparent: '00-00000000000000000000000000000000-0000000000000000-01',
					},
					body,
				}),
			);
			expect(forwarded?.headers.get('x-trusted-actor')).toBe('actor_1');
			expect(forwarded?.headers.get('x-forwarded-for')).toBe('203.0.113.9');
			expect(forwarded?.headers.get('x-forwarded-host')).toBe('localhost');
			expect(forwarded?.headers.get('x-forwarded-proto')).toBe('http');
			expect(forwarded?.headers.get('x-real-ip')).toBeNull();
			expect(forwarded?.headers.get('authorization')).toBeNull();
			expect(forwarded?.headers.get('cookie')).toBeNull();
			expect(forwarded?.headers.get('x-request-id')).toBe('request_1');
			expect(forwarded?.headers.get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
			expect(new Uint8Array(await forwarded!.arrayBuffer())).toEqual(body);
			expect(result.headers.get('cache-control')).toBe('no-store');
			expect(result.headers.get('connection')).toBeNull();
			expect(result.headers.get('x-upstream')).toBe('kept');
			expect(result.headers.get('x-request-id')).toBe('request_1');
			const cookies = typeof result.headers.getSetCookie === 'function'
				? result.headers.getSetCookie()
				: [result.headers.get('set-cookie') ?? ''];
			expect(cookies.join('\n')).toContain('first=1');
			expect(cookies.join('\n')).toContain('second=2');
		});

		it('uses only host-selected routing metadata names and strips spoofed values', async () => {
			const compiled = gateway.compile(gatewayDefinition(), { services: [compiledService] });
			let forwarded: Request | undefined;
			const runtime = gateway.create(compiled, {
				requestId: () => 'request-1',
				metadataHeaders: {
					requestId: 'x-product-request-id',
					serviceId: 'x-product-service-id',
					routeId: 'x-product-route-id',
				},
				adapters: adapters(),
				fetch: async (input, init) => {
					forwarded = input instanceof Request ? input : new Request(input, init);
					return new Response('ok');
				},
			});
			const result = await runtime.fetch(
				new Request('https://gateway.example.invalid/api/v1/items', {
					method: 'POST',
					headers: { 'x-product-service-id': 'spoofed' },
				}),
			);
			expect(forwarded?.headers.get('x-product-request-id')).toBe('request-1');
			expect(forwarded?.headers.get('x-product-service-id')).toBe('test-service');
			expect(forwarded?.headers.get('x-product-route-id')).toBe(compiled.routes[0]?.id);
			expect(result.headers.get('x-product-request-id')).toBe('request-1');
		});

		it('strips response cookies by default', async () => {
			const compiled = gateway.compile(gatewayDefinition(), { services: [compiledService] });
			const runtime = gateway.create(compiled, {
				adapters: adapters(),
				fetch: () => Promise.resolve(new Response('ok', { headers: { 'Set-Cookie': 'secret=1' } })),
			});
			const result = await runtime.fetch(new Request('http://localhost/api/v1/items', { method: 'POST' }));
			expect(result.headers.get('set-cookie')).toBeNull();
		});

		for (const mode of ['no-store', 'pass-through'] as const) {
			it(`preserves credential and correlation policy after connection stripping with ${mode} caching`, async () => {
				const compiled = gateway.compile(
					gatewayDefinition({
						credentials: gateway.credentials({ responseCookies: 'preserve' }),
						cache: mode === 'no-store' ? gateway.noStore() : gateway.passThroughCache(),
					}),
					{ services: [compiledService] },
				);
				const upstreamHeaders = new Headers({
					connection: 'x-private-hop, x-product-request-id',
					'x-private-hop': 'must-not-pass',
					'x-product-request-id': 'untrusted',
					'cache-control': 'public, max-age=60',
					pragma: 'upstream-policy',
				});
				upstreamHeaders.append('set-cookie', 'first=1; Path=/');
				upstreamHeaders.append('set-cookie', 'second=2; Path=/');
				const runtime = gateway.create(compiled, {
					requestId: () => 'owned-request',
					metadataHeaders: { requestId: 'x-product-request-id' },
					adapters: adapters(),
					fetch: async () =>
						new Response('accepted', { status: 201, statusText: 'Accepted upstream', headers: upstreamHeaders }),
				});
				const result = await runtime.fetch(new Request('https://api.example.invalid/api/v1/items', { method: 'POST' }));
				expect(result.status).toBe(201);
				expect(result.statusText).toBe('Accepted upstream');
				expect(result.headers.get('connection')).toBeNull();
				expect(result.headers.get('x-private-hop')).toBeNull();
				expect(result.headers.get('x-request-id')).toBe('owned-request');
				expect(result.headers.get('x-product-request-id')).toBe('owned-request');
				expect(result.headers.get('cache-control')).toBe(mode === 'no-store' ? 'no-store' : 'public, max-age=60');
				expect(result.headers.get('pragma')).toBe(mode === 'no-store' ? 'no-cache' : 'upstream-policy');
				expect(result.headers.getSetCookie()).toEqual(['first=1; Path=/', 'second=2; Path=/']);
				expect(upstreamHeaders.get('x-product-request-id')).toBe('untrusted');
				expect(await result.text()).toBe('accepted');
			});
		}

		it('does not restore preserved cookies nominated by Connection', async () => {
			const compiled = gateway.compile(
				gatewayDefinition({
					credentials: gateway.credentials({ responseCookies: 'preserve' }),
				}),
				{ services: [compiledService] },
			);
			const runtime = gateway.create(compiled, {
				adapters: adapters(),
				fetch: async () =>
					new Response('accepted', { headers: { connection: 'set-cookie', 'set-cookie': 'hop=secret' } }),
			});
			const result = await runtime.fetch(new Request('https://api.example.invalid/api/v1/items', { method: 'POST' }));
			expect(result.headers.get('set-cookie')).toBeNull();
			expect(result.headers.get('cache-control')).toBe('no-store');
			expect(await result.text()).toBe('accepted');
		});

		it('rewrites internal redirect origins and can reject unapproved external redirects', async () => {
			const rewrite = gateway.compile(gatewayDefinition(), { services: [compiledService] });
			const rewriteRuntime = gateway.create(rewrite, {
				adapters: adapters(),
				fetch: () =>
					Promise.resolve(
						new Response('decoded redirect body', {
							status: 302,
							headers: {
								Location: 'http://127.0.0.1:8787/next?ok=1',
								Connection: 'content-encoding',
								'Content-Encoding': 'gzip',
								'Content-Length': '1',
							},
						}),
					),
			});
			const rewritten = await rewriteRuntime.fetch(
				new Request('https://api.example.invalid/api/v1/items', { method: 'POST' }),
			);
			expect(await rewritten.text()).toBe('decoded redirect body');
			expect(rewritten.headers.get('location')).toBe('https://api.example.invalid/next?ok=1');
			expect(rewritten.headers.get('content-encoding')).toBeNull();
			expect(rewritten.headers.get('content-length')).toBeNull();

			const reject = gateway.compile(
				gatewayDefinition({
					redirects: gateway.redirects({ mode: 'reject-cross-origin' }),
					cache: gateway.passThroughCache(),
				}),
				{ services: [compiledService] },
			);
			let discardedRedirect = false;
			const rejectRuntime = gateway.create(reject, {
				requestId: () => 'rejected-request',
				metadataHeaders: { requestId: 'x-product-request-id' },
				adapters: adapters(),
				fetch: () =>
					Promise.resolve(
						new Response(
							new ReadableStream<Uint8Array>({
								cancel() {
									discardedRedirect = true;
								},
							}),
							{ status: 302, headers: { Location: 'https://evil.example/path' } },
						),
					),
			});
			const rejected = await rejectRuntime.fetch(
				new Request('https://api.example.invalid/api/v1/items', { method: 'POST' }),
			);
			expect(rejected.status).toBe(502);
			expect(discardedRedirect).toBe(true);
			// Problems own their no-store header even when upstream caching passes through.
			expect(rejected.headers.get('cache-control')).toBe('no-store');
			expect(rejected.headers.get('pragma')).toBeNull();
			expect(rejected.headers.get('x-request-id')).toBe('rejected-request');
			expect(rejected.headers.get('x-product-request-id')).toBe('rejected-request');
			expect((await rejected.json() as { type: string }).type).toContain('invalid-redirect');
		});

		it('rejects malformed Content-Length before contacting upstream', async () => {
			const compiled = gateway.compile(gatewayDefinition(), { services: [compiledService] });
			let upstreamCalls = 0;
			const runtime = gateway.create(compiled, {
				adapters: adapters(),
				fetch: () => {
					upstreamCalls += 1;
					return Promise.resolve(new Response('unexpected'));
				},
			});
			const result = await runtime.fetch(
				new Request('http://localhost/api/v1/items', {
					method: 'POST',
					headers: { 'content-length': '4.5' },
					body: '1234',
				}),
			);
			expect(result.status).toBe(400);
			expect((await result.json() as { type: string }).type).toBe('urn:utils:gateway:invalid-request');
			expect(upstreamCalls).toBe(0);
		});

		it('rejects bodies larger than the explicit gateway policy', async () => {
			const compiled = gateway.compile(gatewayDefinition(), { services: [compiledService] });
			const runtime = gateway.create(compiled, {
				adapters: adapters(),
				fetch: () => Promise.resolve(new Response('unexpected')),
			});
			const result = await runtime.fetch(
				new Request('http://localhost/api/v1/items', {
					method: 'POST',
					body: 'this body exceeds sixteen bytes',
				}),
			);
			expect(result.status).toBe(413);
		});
	});

	describe('gateway host behavior', () => {
		it('mounts service definitions without acquiring listener or service-runtime ownership', () => {
			const compiled = gateway.compile(gatewayDefinition(), { services: [compiledService] });
			const runtime = gateway.create(compiled, {
				adapters: adapters(),
				fetch: () => Promise.resolve(new Response('ok')),
			});

			expect(Object.keys(runtime)).toEqual(['fetch']);
			expect('listen' in runtime).toBe(false);
			expect('close' in runtime).toBe(false);
			expect(Symbol.asyncDispose in runtime).toBe(false);
		});
	});
}
