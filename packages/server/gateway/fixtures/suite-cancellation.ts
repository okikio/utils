import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as gateway from '../mod.ts';
import { adapters, compiledService, gatewayDefinition, Public } from './suite-fixture.ts';

/** Register the suite cancellation cases in the parent suite. */
export function registerCases() {
	it('cancels an unread upstream body when the caller aborts and releases its reader', async () => {
		const compiled = gateway.compile(gatewayDefinition(), { services: [compiledService] });
		const cancelled = Promise.withResolvers<void>();
		const source = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.enqueue(new Uint8Array([1]));
			},
			cancel() {
				cancelled.resolve();
			},
		});
		const runtime = gateway.create(compiled, {
			adapters: adapters(),
			fetch: async () => new Response(source),
		});
		const controller = new AbortController();
		const result = await runtime.fetch(
			new Request('http://localhost/api/v1/items', { method: 'POST', signal: controller.signal }),
		);
		controller.abort(new Error('stop unread body'));
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			await Promise.race([
				cancelled.promise,
				new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(new Error('Upstream body was not cancelled.')), 1000);
				}),
			]);
		} finally {
			if (timer !== undefined) clearTimeout(timer);
			await result.body?.cancel().catch(() => undefined);
		}
		expect(source.locked).toBe(false);
	});

	describe('gateway local time provider', () => {
		it('constructs timeout policy without reading the global Temporal property', () => {
			const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Temporal');
			// Policy construction must use the imported provider, even if another
			// application dependency removes or replaces the ambient global later.
			Object.defineProperty(globalThis, 'Temporal', {
				configurable: true,
				get() {
					throw new Error('Global Temporal must not be read during policy construction.');
				},
			});
			try {
				const policy = gateway.policy({ id: 'local-time.timeout', endpoints: [Public], timeout: 'PT1S' });
				expect(policy.timeout?.toString()).toBe('PT1S');
			} finally {
				if (descriptor === undefined) Reflect.deleteProperty(globalThis, 'Temporal');
				else Object.defineProperty(globalThis, 'Temporal', descriptor);
			}
		});
	});
}
