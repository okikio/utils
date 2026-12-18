import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as request from '../mod.ts';
import { assertIssue, expectAsyncIssue } from './suite-fixture.ts';

/** Register the suite framing cases in the parent suite. */
export function registerCases() {
	describe('request body framing and native form parsing', () => {
		it('rejects and releases promptly while delayed source cancellation stays observable', async () => {
			let enter!: () => void;
			const entered = new Promise<void>((resolve) => enter = resolve);
			let release!: () => void;
			const gate = new Promise<void>((resolve) => release = resolve);
			const reason = { kind: 'caller-abort' };
			const events: string[] = [];
			const cancellationReasons: unknown[] = [];
			const source = new ReadableStream<Uint8Array>({
				async cancel(value) {
					cancellationReasons.push(value);
					enter();
					await gate;
					events.push('cancel-completed');
				},
			});
			const controller = new AbortController();
			const value = new Request(
				'https://service.invalid',
				{
					method: 'POST',
					body: source,
					signal: controller.signal,
					duplex: 'half',
				} as RequestInit & { duplex: 'half' },
			);
			const pending = request.readBody(value);
			const terminal = pending.then(
				() => ({ kind: 'fulfilled' as const }),
				(error: unknown) => {
					events.push('read-rejected');
					return { kind: 'rejected' as const, error };
				},
			);
			try {
				controller.abort(reason);
				await entered;
				expect(value.body!.locked).toBe(false);
				const result = await terminal;
				expect(result.kind).toBe('rejected');
				if (result.kind === 'rejected') expect(result.error).toBe(reason);
				expect(cancellationReasons).toEqual([reason]);
				expect(events).toEqual(['read-rejected']);
				release();
				expect(await request.bodyCleanup(value)).toEqual({ status: 'cancelled' });
				expect(events).toEqual(['read-rejected', 'cancel-completed']);
				expect(value.body!.locked).toBe(false);
			} finally {
				release();
				await terminal;
			}
		});

		it('retains the body-limit issue when overflow cancellation rejects', async () => {
			const privateDetail = 'body-overflow-teardown';
			const cleanup = new Error(`Private transport detail ${privateDetail}.`);
			const source = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new Uint8Array([1, 2]));
				},
				cancel() {
					throw cleanup;
				},
			});
			const value = new Request(
				'https://service.invalid',
				{
					method: 'POST',
					body: source,
					duplex: 'half',
				} as RequestInit & { duplex: 'half' },
			);
			const results = await Promise.allSettled([request.readBody(value, { maximumBodyBytes: 1 })]);
			const result = results[0]!;
			expect(result.status).toBe('rejected');
			if (result.status !== 'rejected') throw new Error('Overflow was admitted.');
			assertIssue(result.reason, 'body-too-large');
			const error = result.reason as request.RequestTransportError;
			expect(error.cause).toBeUndefined();
			expect(await request.bodyCleanup(value)).toEqual({ status: 'failed', error: cleanup });
			expect(JSON.stringify(error.issues)).not.toContain(privateDetail);
			expect(value.body!.locked).toBe(false);
		});

		it('retains abort and rejected-undefined cleanup failures and releases the reader', async () => {
			let enter!: () => void;
			const entered = new Promise<void>((resolve) => enter = resolve);
			let release!: () => void;
			const gate = new Promise<void>((resolve) => release = resolve);
			const source = new ReadableStream<Uint8Array>({
				async cancel() {
					enter();
					await gate;
					throw undefined;
				},
			});
			const controller = new AbortController();
			const value = new Request(
				'https://service.invalid',
				{
					method: 'POST',
					body: source,
					signal: controller.signal,
					duplex: 'half',
				} as RequestInit & { duplex: 'half' },
			);
			const terminal = Promise.allSettled([request.readBody(value)]);
			try {
				controller.abort(null);
				await entered;
				expect(value.body!.locked).toBe(false);
				const result = (await terminal)[0]!;
				expect(result.status).toBe('rejected');
				if (result.status !== 'rejected') throw new Error('Abort was admitted.');
				expect(result.reason).toBe(null);
				release();
				expect(await request.bodyCleanup(value)).toEqual({ status: 'failed', error: undefined });
				expect(value.body!.locked).toBe(false);
			} finally {
				release();
				await terminal;
			}
		});

		it('preserves a null caller abort reason when cancellation succeeds', async () => {
			const controller = new AbortController();
			const source = new ReadableStream<Uint8Array>();
			const value = new Request(
				'https://service.invalid',
				{
					method: 'POST',
					body: source,
					signal: controller.signal,
					duplex: 'half',
				} as RequestInit & { duplex: 'half' },
			);
			const terminal = Promise.allSettled([request.readBody(value)]);
			controller.abort(null);
			const result = (await terminal)[0]!;
			expect(result.status).toBe('rejected');
			if (result.status !== 'rejected') throw new Error('Abort was admitted.');
			expect(result.reason).toBe(null);
			expect(value.body!.locked).toBe(false);
		});

		it('retains the admitted form-field budget while waiting for request bytes', async () => {
			let source!: ReadableStreamDefaultController<Uint8Array>;
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					source = controller;
				},
			});
			const options = { maximumFormFields: 1 };
			const pending = request.parseForm(
				new Request(
					'https://service.invalid',
					{
						method: 'POST',
						headers: { 'content-type': 'application/x-www-form-urlencoded' },
						body,
						duplex: 'half',
					} as RequestInit & { duplex: 'half' },
				),
				options,
			);
			options.maximumFormFields = 2;
			source.enqueue(new TextEncoder().encode('first=one&second=two'));
			source.close();
			await expectAsyncIssue(pending, 'invalid-form');
		});

		it('does not trust Content-Length when Transfer-Encoding defines framing', async () => {
			const requestValue = new Request('https://service.invalid', { method: 'POST', body: '12345' });
			Object.defineProperty(requestValue, 'headers', {
				value: new Headers({ 'Content-Length': '999', 'Transfer-Encoding': 'chunked' }),
			});
			expect(await request.readBody(requestValue, { maximumBodyBytes: 8 })).toEqual(new TextEncoder().encode('12345'));
		});

		it('enforces the actual streamed byte count when Transfer-Encoding is present', async () => {
			const value = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new TextEncoder().encode('12345'));
					controller.close();
				},
			});
			const requestValue = new Request(
				'https://service.invalid',
				{ method: 'POST', body: value, duplex: 'half' } as RequestInit,
			);
			Object.defineProperty(requestValue, 'headers', {
				value: new Headers({ 'Content-Length': '1', 'Transfer-Encoding': 'chunked' }),
			});
			await expectAsyncIssue(request.readBody(requestValue, { maximumBodyBytes: 4 }), 'body-too-large');
		});

		it('delegates URL-encoded decoding to the platform parser for opaque token values', async () => {
			const token = 'eyJhbGciOiJIUzI1NiJ9.a%2Bb%2Fc%3D%3D.signature';
			const parsed = await request.parseForm(
				new Request('https://service.invalid', {
					method: 'POST',
					headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
					body: `assertion=${token}&state=a%3Db%26c`,
				}),
			);
			expect(parsed.assertion).toBe('eyJhbGciOiJIUzI1NiJ9.a+b/c==.signature');
			expect(parsed.state).toBe('a=b&c');
		});
	});

	describe('request correlation and memo ownership', () => {
		it('continues valid W3C context with a fresh span and sanitized request ID', async () => {
			const incomingTrace = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
			const raw = new Request('https://service.invalid', {
				headers: {
					traceparent: incomingTrace,
					tracestate: 'vendor=value',
					'x-request-id': 'request_123',
				},
			});
			const first = await request.correlation(raw, { trustRequestId: true });
			const second = await request.correlation(raw, { trustRequestId: true });
			expect(second).toBe(first);
			expect(first).toMatchObject({
				requestId: 'request_123',
				traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
				parentSpanId: '00f067aa0ba902b7',
				traceFlags: '01',
				traceState: 'vendor=value',
				source: 'continued',
			});
			expect(first.spanId).toMatch(/^[0-9a-f]{16}$/);
			expect(request.propagationHeaders(first).get('traceparent')).toBe(first.traceparent);
		});

		it('does not trust an inbound request ID unless ingress trust is explicit', async () => {
			const raw = new Request('https://service.invalid', { headers: { 'x-request-id': 'attacker-controlled' } });
			const generated = await request.correlation(raw);
			expect(generated.requestId).not.toBe('attacker-controlled');
			const trusted = await request.correlation(new Request(raw), { trustRequestId: true });
			expect(trusted.requestId).toBe('attacker-controlled');
			const explicit = await request.correlation(new Request(raw), { requestId: 'gateway-owned' });
			expect(explicit.requestId).toBe('gateway-owned');
		});

		it('projects redaction-safe structured correlation fields', async () => {
			const value = await request.correlation(new Request('https://service.invalid'));
			const fields = request.correlationFields(value, {
				service: 'imports',
				operationId: 'imports.list',
				routeId: 'GET /imports',
			});
			expect(fields).toMatchObject({
				request_id: value.requestId,
				trace_id: value.traceId,
				span_id: value.spanId,
				service: 'imports',
				operation_id: 'imports.list',
				route_id: 'GET /imports',
			});
			expect(JSON.stringify(fields)).not.toContain('authorization');
			expect(JSON.stringify(fields)).not.toContain('cookie');
		});

		it('replaces malformed parent context rather than forwarding it', async () => {
			const value = await request.correlation(
				new Request('https://service.invalid', {
					headers: { traceparent: '00-not-a-trace', 'x-request-id': 'bad\trequest' },
				}),
			);
			expect(value.source).toBe('replaced-invalid-parent');
			expect(value.traceId).toMatch(/^[0-9a-f]{32}$/);
			expect(value.requestId).not.toBe('bad\trequest');
			expect(value.parentSpanId).toBeUndefined();
		});

		it('snapshots correlation options before memoized work can observe caller mutation', async () => {
			const options = { sampled: true };
			const pending = request.correlation(new Request('https://service.invalid'), options);
			options.sampled = false;
			const value = await pending;
			expect(value.traceFlags).toBe('01');
		});

		it('snapshots memo rejection policy before an in-flight loader settles', async () => {
			const owner = {};
			const options = { cacheRejected: false };
			let reject!: (reason: Error) => void;
			const pending = request.memoize(owner, 'mutable-policy', () =>
				new Promise<never>((_, fail) => {
					reject = fail;
				}), options);
			await Promise.resolve();
			options.cacheRejected = true;
			reject(new Error('first failure'));
			await expect(pending).rejects.toThrow('first failure');

			const recovered = await request.memoize(owner, 'mutable-policy', () => 'fresh');
			expect(recovered).toBe('fresh');
		});

		it('shares pending work, retries rejected loads, and disposes request-owned values', async () => {
			const owner = {};
			const key = {};
			let calls = 0;
			const load = async () => {
				calls += 1;
				await Promise.resolve();
				return { value: calls };
			};
			const [left, right] = await Promise.all([
				request.memoize(owner, key, load),
				request.memoize(owner, key, load),
			]);
			expect(left).toBe(right);
			expect(calls).toBe(1);

			let failures = 0;
			await expect(request.memoize(owner, 'failure', () => {
				failures += 1;
				throw new Error('failed');
			})).rejects.toThrow('failed');
			await expect(request.memoize(owner, 'failure', () => {
				failures += 1;
				throw new Error('failed again');
			})).rejects.toThrow('failed again');
			expect(failures).toBe(2);

			let disposed = false;
			await request.memoize(owner, 'disposable', () => ({
				[Symbol.dispose]() {
					disposed = true;
				},
			}));
			await request.disposeMemo(owner);
			expect(disposed).toBe(true);
		});
	});
}
