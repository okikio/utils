import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import * as endpoint from '../endpoint/mod.ts';
import * as service from '../service/mod.ts';
import * as response from '@okikio/http/response';
import * as client from '../client.ts';
import { bounds } from './client-fixture.ts';

/** Register the client ownership cases in the parent suite. */
export function registerCases() {
	describe('client body ownership', () => {
		it('transfers streaming success without reading the body', async () => {
			let pulls = 0, cancelled = false;
			const Stream = response.stream(schema.unknown(), { id: 'stream', description: 'Bytes.' });
			const Route = endpoint.get({ id: 'stream', path: '/bytes', responses: [Stream] });
			const native = new Response(
				new ReadableStream<Uint8Array>({
					pull() {
						pulls++;
					},
					cancel() {
						cancelled = true;
					},
				}, { highWaterMark: 0 }),
				{ headers: { 'content-type': 'application/octet-stream' } },
			);
			const result = await client.create(Route, {
				...bounds,
				baseUrl: 'https://local.invalid',
				fetch: async () => native,
			})
				.invoke(Route.operations[0], {});
			if (result.kind !== 'success') throw new Error('Expected stream');
			expect(result.value).toBe(native);
			expect(pulls).toBe(0);
			await result.value.body?.cancel();
			expect(cancelled).toBe(true);
		});

		it('preserves caller cancellation during a pending bounded JSON read', async () => {
			const Json = endpoint.get({
				id: 'json',
				path: '/json',
				responses: [response.ok(schema.string(), { description: 'Text.' })],
			});
			const abort = new AbortController();
			const reason = new Error('caller cancelled');
			const pending = client.create(Json, {
				...bounds,
				baseUrl: 'https://local.invalid',
				fetch: async () =>
					new Response(
						new ReadableStream<Uint8Array>({
							pull() {
								abort.abort(reason);
							},
						}),
						{ headers: { 'content-type': 'application/json' } },
					),
			}).invoke(Json.operations[0], {}, { signal: abort.signal });
			await expect(pending).rejects.toBe(reason);
		});
	});

	it('keeps client decode, real wire output and OpenAPI schema direction aligned', async () => {
		const numeric = codec.define({
			decode: schema.transform(schema.string(), Number),
			encode: schema.transform(schema.number(), String),
		});
		const Output = response.ok(numeric, {
			id: 'numeric',
			description: 'Numeric application, string wire.',
			jsonSchema: { type: 'string' },
		});
		const Route = endpoint.get({ id: 'number', path: '/number', responses: [Output] });
		const Api = service.define({ id: 'numbers', path: '/', endpoints: [Route] });
		const compiled = service.compile(
			service.implement(Api, { endpoints: [endpoint.handler(Route, () => response.create(Output, 42))] }),
		);
		const before = service.document(compiled);
		await using runtime = service.create(compiled, { host: {} });
		const result = await client.create(Route, { ...bounds, baseUrl: 'https://local.invalid', fetch: runtime.fetch })
			.invoke(
				Route.operations[0],
				{},
			);
		if (result.kind !== 'success') throw new Error('Expected numeric success');
		expect(result.value).toBe(42);
		const api = await service.openapi(compiled, { title: 'Numbers', version: '1' });
		expect(JSON.stringify(api.paths)).toContain('"type":"string"');
		expect(service.document(compiled)).toBe(before);
		expect(Object.isFrozen(before.routes)).toBe(true);
	});

	it('preserves repeated query/form values and typed wire headers without schema re-evaluation', async () => {
		const Output = response.ok(schema.unknown(), { description: 'Captured wire.' });
		const Route = endpoint.post({
			id: 'forms',
			path: '/forms',
			query: schema.object({ tag: schema.array(schema.string()) }),
			header: schema.object({ 'x-owner': schema.string() }, { unknownKeys: 'strip' }),
			cookie: schema.object({ session: schema.string() }),
			form: schema.object({ tag: schema.array(schema.string()) }),
			responses: [Output],
		});
		const Api = service.define({ id: 'forms', path: '/', endpoints: [Route] });
		await using runtime = service.create(
			service.compile(service.implement(Api, {
				endpoints: [endpoint.handler(Route, ({ input }) => response.create(Output, input))],
			})),
			{ host: {} },
		);
		const result = await client.create(Route, { ...bounds, baseUrl: 'https://local.invalid', fetch: runtime.fetch })
			.invoke(
				Route.operations[0],
				{
					query: { tag: ['a', 'b'] },
					header: { 'x-owner': 'test' },
					cookie: { session: 'opaque' },
					form: { tag: ['one', 'two'] },
				},
			);
		if (result.kind !== 'success') throw new Error('Expected form success');
		expect(result.value).toEqual({
			query: { tag: ['a', 'b'] },
			header: { 'x-owner': 'test' },
			cookie: { session: 'opaque' },
			form: { tag: ['one', 'two'] },
		});
	});

	it('refuses an undeclared inverse for a transforming Standard Schema before fetching', () => {
		let fetched = false;
		const Route = endpoint.get({
			id: 'transform',
			path: '/transform',
			responses: [response.ok(schema.transform(schema.string(), Number), { description: 'Needs an explicit codec.' })],
		});
		expect(() =>
			client.create(Route, {
				...bounds,
				baseUrl: 'https://local.invalid',
				fetch: () => {
					fetched = true;
					return Response.json('1');
				},
			})
		).toThrow(TypeError);
		expect(fetched).toBe(false);
	});

	it('returns no body for HEAD and permits omitted representation media metadata without reading it', async () => {
		const Route = endpoint.head({
			id: 'head.metadata',
			path: '/head',
			responses: [response.ok(schema.string(), { description: 'GET representation.' })],
		});
		const caller = client.create(Route, {
			...bounds,
			baseUrl: 'https://local.invalid',
			fetch: () => new Response(null, { status: 200 }),
		});
		const value = await caller.invoke(Route.operations[0], {});
		expect(value.kind).toBe('success');
		if (value.kind === 'success') expect(value.value).toBeUndefined();
	});
}
