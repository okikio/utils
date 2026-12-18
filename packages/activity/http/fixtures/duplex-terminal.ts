import { it } from 'node:test';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as duplex from '../duplex.ts';
import { listen } from '../../fixtures/http.ts';
import { attempt, authenticate, authorize, client, gate, noop, provider, request, Save } from './duplex-fixture.ts';

/** Register the duplex terminal cases in the parent suite. */
export function registerCases() {
	it('holds terminal success behind a fire-and-forget authority call', async () => {
		const entered = gate();
		const released = gate();
		await using ctx = context.create({ id: 'duplex-terminal-barrier' });
		const host = duplex.handler({
			provider: provider(async (_ctx, _attempt, control) => {
				void control.heartbeat('started');
				return { type: 'success', value: 'saved' };
			}),
			activities: [Save],
			authenticate,
			authorize,
		});
		await using server = await listen(host);
		let finished = false;
		const pending = client(server.url).run(ctx, attempt(ctx), {
			async heartbeat() {
				entered.resolve();
				await released.promise;
			},
		}).then((value) => {
			finished = true;
			return value;
		});
		await entered.promise;
		expect(finished).toBe(false);
		released.resolve();
		expect(await pending).toEqual({ type: 'success', value: 'saved' });
		await host.close();
	});

	it('reports a detached authority call that rejects with undefined as a fault', async () => {
		await using ctx = context.create({ id: 'duplex-undefined-control-failure' });
		const host = duplex.handler({
			provider: provider(async (_ctx, _attempt, control) => {
				// Serialization can reject before the reverse call reaches the caller.
				void control.heartbeat({
					toJSON() {
						throw undefined;
					},
				});
				return { type: 'success', value: 'saved' };
			}),
			activities: [Save],
			authenticate,
			authorize,
		});
		await using server = await listen(host);
		try {
			const result = await client(server.url).run(ctx, attempt(ctx), noop);
			expect(result.type).toBe('fault');
			expect(ctx.signal.aborted).toBe(false);
		} finally {
			await host.close();
		}
	});

	it('retains admission after caller cleanup timeout until provider cleanup actually joins', async () => {
		const entered = gate();
		const stopped = gate();
		const cleanup = gate();
		const controller = new AbortController();
		await using ctx = context.create({ id: 'duplex-slow-cleanup', signal: controller.signal });
		const host = duplex.handler({
			provider: provider(async (host) => {
				entered.resolve();
				await new Promise<void>((resolve) => host.signal.addEventListener('abort', () => resolve(), { once: true }));
				stopped.resolve();
				await cleanup.promise;
				return { type: 'cancelled', reason: 'done' };
			}),
			activities: [Save],
			authenticate,
			authorize,
			concurrency: 1,
			cleanupMs: 25,
		});
		await using server = await listen(host);
		const pending = client(server.url, { cleanupMs: 25 }).run(ctx, attempt(ctx), noop);
		await entered.promise;
		controller.abort();
		await stopped.promise;
		expect((await pending).type).toBe('lost');
		await using next = context.create({ id: 'duplex-next' });
		const response = await fetch(server.url, request(attempt(next), 'start'));
		expect(response.status).toBe(503);
		cleanup.resolve();
		await host.close();
	});

	it('retires an unread response after its finite deadline without starting provider work', async () => {
		let called = false;
		await using ctx = context.create({ id: 'duplex-backpressure' });
		const host = duplex.handler({
			provider: provider(async () => {
				called = true;
				return { type: 'success', value: 'saved' };
			}),
			activities: [Save],
			authenticate,
			authorize,
			timeoutMs: 10,
			cleanupMs: 10,
		});
		const response = await host(request(attempt(ctx), 'start'));
		// Native TransformStream backpressure blocks hello until demand; closing forces finite cancellation.
		await host.close();
		expect(called).toBe(false);
		await response.body?.cancel().catch(() => undefined);
	});

	it('does not publish a session when close wins an asynchronous authorization race', async () => {
		const entered = gate();
		const release = gate();
		let called = false;
		await using ctx = context.create({ id: 'duplex-close-race' });
		const host = duplex.handler({
			provider: provider(async () => {
				called = true;
				return { type: 'success', value: 'saved' };
			}),
			activities: [Save],
			authenticate,
			authorize: async () => {
				entered.resolve();
				await release.promise;
				return true;
			},
		});
		const pending = host(request(attempt(ctx), 'start'));
		await entered.promise;
		await host.close();
		release.resolve();
		expect((await pending).status).toBe(503);
		expect(called).toBe(false);
	});

	it('does not start provider work if disconnect wins asynchronous authorization', async () => {
		const entered = gate();
		const release = gate();
		let called = false;
		const cancelled = new AbortController();
		await using ctx = context.create({ id: 'duplex-auth-disconnect' });
		const host = duplex.handler({
			provider: provider(async () => {
				called = true;
				return { type: 'success', value: 'saved' };
			}),
			activities: [Save],
			authenticate,
			authorize: async () => {
				entered.resolve();
				await release.promise;
				return true;
			},
		});
		const initial = request(attempt(ctx), 'start');
		const pending = host(new Request(initial, { signal: cancelled.signal }));
		await entered.promise;
		cancelled.abort();
		release.resolve();
		expect((await pending).status).toBe(408);
		expect(called).toBe(false);
		await host.close();
	});

	it('bounds total reverse calls and fails instead of running an unbounded loop', async () => {
		await using ctx = context.create({ id: 'duplex-limit' });
		const host = duplex.handler({
			provider: provider(async (_ctx, _attempt, control) => {
				await control.heartbeat();
				await control.heartbeat();
				return { type: 'success', value: 'saved' };
			}),
			activities: [Save],
			authenticate,
			authorize,
			maximumCalls: 1,
		});
		await using server = await listen(host);
		expect((await client(server.url).run(ctx, attempt(ctx), noop)).type).toBe('fault');
		await host.close();
	});
}
