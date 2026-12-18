import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as gateway from '../mod.ts';
import { adapters, compiledService, gatewayDefinition, Observer, serviceDefinition, settle } from './suite-fixture.ts';

/** Register the suite lifecycle cases in the parent suite. */
export function registerCases() {
	describe('gateway lifecycle', () => {
		it('propagates caller cancellation during bounded body reads without contacting upstream', async () => {
			const compiled = gateway.compile(gatewayDefinition(), { services: [compiledService] });
			let upstreamCalls = 0;
			const runtime = gateway.create(compiled, {
				adapters: adapters(),
				fetch: () => {
					upstreamCalls += 1;
					return Promise.resolve(new Response('unexpected'));
				},
			});
			const controller = new AbortController();
			const body = new ReadableStream<Uint8Array>({
				start(stream) {
					stream.enqueue(new TextEncoder().encode('partial'));
				},
			});
			const request = new Request(
				'http://localhost/api/v1/items',
				{
					method: 'POST',
					body,
					signal: controller.signal,
					duplex: 'half',
				} as RequestInit & { duplex: 'half' },
			);
			const pending = runtime.fetch(request);
			await Promise.resolve();
			const reason = new DOMException('Caller cancelled the request.', 'AbortError');
			controller.abort(reason);

			await expect(pending).rejects.toBe(reason);
			expect(upstreamCalls).toBe(0);
		});

		it('emits redacted events and waits for response-body completion', async () => {
			const definition = gatewayDefinition({
				observers: true,
				credentials: gateway.credentials({ responseCookies: 'preserve' }),
			});
			const compiled = gateway.compile(definition, { services: [compiledService] });
			const events: gateway.GatewayObserverEvent[] = [];
			const runtime = gateway.create(compiled, {
				adapters: adapters(),
				observers: [gateway.observer.handler(Observer, (event) => {
					events.push(event);
				})],
				fetch: () => Promise.resolve(new Response('streamed')),
			});
			const result = await runtime.fetch(
				new Request('http://localhost/api/v1/items?token=secret', {
					method: 'POST',
					headers: { Authorization: 'Bearer secret' },
				}),
			);
			expect(events.map((event) => event.kind)).toEqual(['forwarding', 'response']);
			expect(await result.text()).toBe('streamed');
			await Promise.resolve();
			expect(events.map((event) => event.kind)).toEqual(['forwarding', 'response', 'completed']);
			expect(events[0]).toMatchObject({
				gatewayId: 'public-gateway',
				serviceId: 'test-service',
				pathname: '/api/v1/items',
			});
			expect(events[0]?.pathname).not.toContain('secret');
			expect(events[2]?.responseBytes).toBe(8);
		});

		it('delivers a completion-only subscription after consuming the response', async () => {
			const Completed = gateway.observer.define({
				id: 'gateway.completed',
				description: 'Records only completed response delivery.',
				events: ['completed'],
			});
			const definition = gateway.define({
				id: 'completion-gateway',
				services: [gateway.mount(serviceDefinition, { origin: 'http://127.0.0.1:8787' })],
				observers: [Completed],
			});
			const completed = Promise.withResolvers<gateway.GatewayObserverEvent>();
			const events: gateway.GatewayObserverEvent[] = [];
			const runtime = gateway.create(gateway.compile(definition, { services: [compiledService] }), {
				observers: [gateway.observer.handler(Completed, (event) => {
					events.push(event);
					completed.resolve(event);
				})],
				fetch: async () => new Response('accepted'),
			});
			const result = await runtime.fetch(new Request('https://api.example.invalid/api/v1/items', { method: 'POST' }));
			expect(events).toEqual([]);
			expect(await result.text()).toBe('accepted');
			expect(await completed.promise).toMatchObject({ kind: 'completed', status: 200, responseBytes: 8 });
			expect(events).toHaveLength(1);
		});

		it('delivers exact binary bytes and metadata without a deadline or observer', async () => {
			const runtime = gateway.create(gateway.compile(gatewayDefinition(), { services: [compiledService] }), {
				adapters: adapters(),
				requestId: () => 'body-request',
				fetch: async () =>
					new Response(
						new ReadableStream<Uint8Array>({
							start(controller) {
								controller.enqueue(new Uint8Array([0, 1]));
								controller.enqueue(new Uint8Array([2, 255]));
								controller.close();
							},
						}),
						{
							status: 202,
							statusText: 'Accepted upstream',
							headers: { 'content-type': 'application/octet-stream', 'x-source': 'kept' },
						},
					),
			});
			const result = await runtime.fetch(new Request('http://localhost/api/v1/items', { method: 'POST' }));
			expect([...new Uint8Array(await result.arrayBuffer())]).toEqual([0, 1, 2, 255]);
			expect(result.status).toBe(202);
			expect(result.statusText).toBe('Accepted upstream');
			expect(result.headers.get('content-type')).toBe('application/octet-stream');
			expect(result.headers.get('x-source')).toBe('kept');
			expect(result.headers.get('x-request-id')).toBe('body-request');
		});

		it(
			'forwards consumer cancellation exactly once without a deadline or observer',
			{ timeout: 15_000 },
			async (test) => {
				const release = Promise.withResolvers<void>();
				const pulls: Promise<void>[] = [];
				const reason = Object.freeze({ message: 'consumer stopped' });
				let cancellations = 0;
				let cancelled: unknown;
				let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
				let stopping: ReturnType<typeof settle<void>> | undefined;
				let interrupted: Awaited<ReturnType<typeof settle<void>>> | undefined;
				let cleanup: Awaited<ReturnType<typeof settle<void>>> | undefined;
				const stop = () => {
					release.resolve();
					if (reader !== undefined) stopping = settle(reader.cancel(test.signal.reason));
				};
				test.signal.addEventListener('abort', stop, { once: true });
				const runtime = gateway.create(gateway.compile(gatewayDefinition(), { services: [compiledService] }), {
					adapters: adapters(),
					fetch: async () =>
						new Response(
							new ReadableStream<Uint8Array>({
								start(controller) {
									controller.enqueue(new Uint8Array([1, 2, 3]));
								},
								pull() {
									pulls.push(release.promise);
									return release.promise;
								},
								cancel(value) {
									cancellations += 1;
									cancelled = value;
									release.resolve();
								},
							}),
						),
				});
				try {
					const result = await runtime.fetch(
						new Request('http://localhost/api/v1/items', { method: 'POST', signal: test.signal }),
					);
					reader = result.body!.getReader();
					const first = await reader.read();
					expect(first.done).toBe(false);
					expect([...(first.value ?? [])]).toEqual([1, 2, 3]);
				} finally {
					try {
						if (reader !== undefined) cleanup = await settle(reader.cancel(reason));
					} finally {
						release.resolve();
						await Promise.all(pulls);
						interrupted = await stopping;
						reader?.releaseLock();
						test.signal.removeEventListener('abort', stop);
					}
				}
				expect(cleanup?.status).toBe('fulfilled');
				if (interrupted?.status === 'rejected') expect(interrupted.reason).toBe(test.signal.reason);
				expect(cancellations).toBe(1);
				expect(cancelled).toBe(reason);
			},
		);

		it('preserves upstream stream failure identity without a deadline or observer', async () => {
			const reason = new Error('upstream stream failed');
			const runtime = gateway.create(gateway.compile(gatewayDefinition(), { services: [compiledService] }), {
				adapters: adapters(),
				fetch: async () =>
					new Response(
						new ReadableStream<Uint8Array>({
							start(controller) {
								controller.error(reason);
							},
						}),
					),
			});
			const result = await runtime.fetch(new Request('http://localhost/api/v1/items', { method: 'POST' }));
			const consumed = await settle(result.arrayBuffer());
			expect(consumed.status).toBe('rejected');
			if (consumed.status === 'rejected') expect(consumed.reason).toBe(reason);
		});

		for (const kind of ['failed', 'aborted'] as const) {
			it(`tracks a ${kind}-only subscription through response delivery`, { timeout: 15_000 }, async (test) => {
				const Terminal = gateway.observer.define({
					id: `gateway.${kind}.only`,
					description: 'One terminal delivery outcome.',
					events: [kind],
				});
				const definition = gateway.define({
					id: `${kind}-gateway`,
					services: [gateway.mount(serviceDefinition, { origin: 'http://127.0.0.1:8787' })],
					observers: [Terminal],
				});
				const events: gateway.GatewayObserverEvent[] = [];
				const observed = Promise.withResolvers<gateway.GatewayObserverEvent>();
				const release = Promise.withResolvers<void>();
				const stopped = Promise.withResolvers<void>();
				const pulls: Promise<void>[] = [];
				const caller = new AbortController();
				const reason = kind === 'failed'
					? new Error('upstream body failed')
					: new DOMException('Caller stopped the body.', 'AbortError');
				let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
				let read: ReturnType<typeof settle<ReadableStreamReadResult<Uint8Array>>> | undefined;
				let cleanup: Awaited<ReturnType<typeof settle<void>>> | undefined;
				let stopping: ReturnType<typeof settle<void>> | undefined;
				let interrupted: Awaited<ReturnType<typeof settle<void>>> | undefined;
				const stop = () => {
					caller.abort(test.signal.reason);
					release.resolve();
					stopped.resolve();
					if (reader !== undefined) stopping = settle(reader.cancel(test.signal.reason));
				};
				test.signal.addEventListener('abort', stop, { once: true });
				const runtime = gateway.create(gateway.compile(definition), {
					observers: [gateway.observer.handler(Terminal, (event) => {
						events.push(event);
						observed.resolve(event);
					})],
					fetch: async () =>
						new Response(
							new ReadableStream<Uint8Array>({
								start(controller) {
									controller.enqueue(new Uint8Array([1, 2, 3]));
								},
								pull(controller) {
									const pending = release.promise.then(() => {
										if (kind === 'failed') controller.error(reason);
									});
									pulls.push(pending);
									return pending;
								},
								cancel() {
									release.resolve();
								},
							}),
						),
				});
				try {
					const result = await runtime.fetch(
						new Request('http://localhost/api/v1/items', { method: 'POST', signal: caller.signal }),
					);
					reader = result.body!.getReader();
					const first = await reader.read();
					expect([...(first.value ?? [])]).toEqual([1, 2, 3]);
					expect(events).toEqual([]);
					read = settle(reader.read());
					if (kind === 'failed') release.resolve();
					else caller.abort(reason);
					const failure = await read;
					expect(failure.status).toBe('rejected');
					if (failure.status === 'rejected') expect(failure.reason).toBe(reason);
					expect(await Promise.race([observed.promise, stopped.promise])).toMatchObject({
						kind,
						status: 200,
						responseBytes: 3,
						completion: { outcome: 'errored', bytes: 3 },
					});
				} finally {
					release.resolve();
					caller.abort(reason);
					if (reader !== undefined) cleanup = await settle(reader.cancel(reason));
					await read;
					await Promise.all(pulls);
					interrupted = await stopping;
					reader?.releaseLock();
					test.signal.removeEventListener('abort', stop);
					stopped.resolve();
				}
				if (interrupted?.status === 'rejected') expect(interrupted.reason).toBe(test.signal.reason);
				if (cleanup?.status === 'rejected') expect(cleanup.reason).toBe(reason);
				expect(events.map((event) => event.kind)).toEqual([kind]);
			});
		}

		it(
			'cancels a stalled upstream response after delivered bytes without a timeout or observer',
			{ timeout: 15_000 },
			async (test) => {
				const caller = new AbortController();
				const release = Promise.withResolvers<void>();
				const pulls: Promise<void>[] = [];
				const reason = new DOMException('Caller stopped response delivery.', 'AbortError');
				let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
				let read: ReturnType<typeof settle<ReadableStreamReadResult<Uint8Array>>> | undefined;
				let cleanup: Awaited<ReturnType<typeof settle<void>>> | undefined;
				let stopping: ReturnType<typeof settle<void>> | undefined;
				let interrupted: Awaited<ReturnType<typeof settle<void>>> | undefined;
				let cancelled: unknown;
				let cancellations = 0;
				const stop = () => {
					caller.abort(test.signal.reason);
					release.resolve();
					if (reader !== undefined) stopping = settle(reader.cancel(test.signal.reason));
				};
				test.signal.addEventListener('abort', stop, { once: true });
				const runtime = gateway.create(gateway.compile(gatewayDefinition(), { services: [compiledService] }), {
					adapters: adapters(),
					fetch: async () =>
						new Response(
							new ReadableStream<Uint8Array>({
								start(controller) {
									controller.enqueue(new Uint8Array([1, 2, 3]));
								},
								pull() {
									pulls.push(release.promise);
									return release.promise;
								},
								cancel(value) {
									cancelled = value;
									cancellations += 1;
									release.resolve();
								},
							}),
						),
				});
				try {
					const result = await runtime.fetch(
						new Request('https://api.example.invalid/api/v1/items', { method: 'POST', signal: caller.signal }),
					);
					reader = result.body!.getReader();
					const first = await reader.read();
					expect(first.done).toBe(false);
					expect([...(first.value ?? [])]).toEqual([1, 2, 3]);
					read = settle(reader.read());
					caller.abort(reason);
					const failure = await read;
					expect(failure.status).toBe('rejected');
					if (failure.status === 'rejected') expect(failure.reason).toBe(reason);
				} finally {
					caller.abort(reason);
					release.resolve();
					if (reader !== undefined) cleanup = await settle(reader.cancel(reason));
					await read;
					await Promise.all(pulls);
					interrupted = await stopping;
					reader?.releaseLock();
					test.signal.removeEventListener('abort', stop);
				}
				if (cleanup?.status === 'rejected') expect(cleanup.reason).toBe(reason);
				if (interrupted?.status === 'rejected') expect(interrupted.reason).toBe(test.signal.reason);
				expect(cancellations).toBe(1);
				expect(cancelled).toBe(reason);
			},
		);

		it('keeps the total timeout active until the upstream body completes', { timeout: 15_000 }, async (test) => {
			const compiled = gateway.compile(
				gatewayDefinition({ timeout: Temporal.Duration.from({ milliseconds: 10 }), observers: true }),
				{ services: [compiledService] },
			);
			const release = Promise.withResolvers<void>();
			const stopped = Promise.withResolvers<void>();
			const observed = Promise.withResolvers<gateway.GatewayObserverEvent>();
			const pulls: Promise<void>[] = [];
			const cancelWork: Promise<void>[] = [];
			const caller = new AbortController();
			const events: gateway.GatewayObserverEvent[] = [];
			let cancelled: unknown;
			let cancellations = 0;
			let bodyController: ReadableStreamDefaultController<Uint8Array> | undefined;
			let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
			let read: ReturnType<typeof settle<ReadableStreamReadResult<Uint8Array>>> | undefined;
			let failure: Awaited<ReturnType<typeof settle<ReadableStreamReadResult<Uint8Array>>>> | undefined;
			let cleanup: Awaited<ReturnType<typeof settle<void>>> | undefined;
			const stop = () => {
				caller.abort(test.signal.reason);
				bodyController?.error(test.signal.reason);
				release.resolve();
				stopped.resolve();
			};
			test.signal.addEventListener('abort', stop, { once: true });
			const runtime = gateway.create(compiled, {
				adapters: adapters(),
				observers: [gateway.observer.handler(Observer, (event) => {
					events.push(event);
					if (event.kind === 'aborted') observed.resolve(event);
				})],
				fetch: async () =>
					new Response(
						new ReadableStream<Uint8Array>({
							start(controller) {
								bodyController = controller;
							},
							pull() {
								pulls.push(release.promise);
								return release.promise;
							},
							cancel(reason) {
								release.resolve();
								const completion = Promise.all(pulls).then(() => {
									cancellations += 1;
									cancelled = reason;
								});
								cancelWork.push(completion);
								return completion;
							},
						}),
					),
			});
			try {
				const result = await runtime.fetch(
					new Request('http://localhost/api/v1/items', { method: 'POST', signal: caller.signal }),
				);
				reader = result.body!.getReader();
				expect(result.status).toBe(200);
				read = settle(reader.read());
				failure = await read;
				expect(failure.status).toBe('rejected');
				if (failure.status !== 'rejected') throw new Error('Stalled response completed without its deadline.');
				expect(failure.reason).toBeInstanceOf(DOMException);
				if (!(failure.reason instanceof DOMException)) throw new Error('Deadline did not retain its DOMException.');
				expect(failure.reason.name).toBe('TimeoutError');
				expect(failure.reason.message).toBe('Gateway deadline exceeded.');
				expect(await Promise.race([observed.promise, stopped.promise])).toMatchObject({
					kind: 'aborted',
					responseBytes: 0,
					completion: { outcome: 'errored', bytes: 0 },
				});
			} finally {
				caller.abort();
				release.resolve();
				await read;
				// This reader owns the delivery lock. The upstream body is owned by
				// the gateway; join its registered cancellation rather than cancelling
				// a locked source stream from the test.
				if (reader !== undefined) cleanup = await settle(reader.cancel());
				await Promise.all(pulls);
				await Promise.all(cancelWork);
				reader?.releaseLock();
				test.signal.removeEventListener('abort', stop);
				stopped.resolve();
			}
			if (cleanup?.status === 'rejected' && failure?.status === 'rejected') expect(cleanup.reason).toBe(failure.reason);
			expect(cancellations).toBe(1);
			if (failure?.status === 'rejected') expect(cancelled).toBe(failure.reason);
			expect(events.map((event) => event.kind)).toEqual(['forwarding', 'response', 'aborted']);
		});

		it('emits denied without exposing query credentials', async () => {
			const definition = gatewayDefinition({ observers: true });
			const compiled = gateway.compile(definition, { services: [compiledService] });
			const events: gateway.GatewayObserverEvent[] = [];
			const runtime = gateway.create(compiled, {
				adapters: adapters(),
				observers: [gateway.observer.handler(Observer, (event) => {
					events.push(event);
				})],
			});
			const result = await runtime.fetch(new Request('https://api.example.invalid/not-mounted?api_key=secret'));
			expect(result.status).toBe(404);
			expect(events).toHaveLength(1);
			expect(events[0]).toMatchObject({ kind: 'denied', pathname: '/not-mounted' });
		});
	});
}
