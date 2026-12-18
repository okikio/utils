import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as context from '@okikio/context';
import * as resource from '@okikio/capability/resource';
import type { ActivityAttemptControl } from '@okikio/workflow';
import * as local from '../local.ts';
import * as activity from '../mod.ts';
import * as processes from '../process.ts';
import * as workers from '../worker.ts';
import {
	attempt,
	Engine,
	PairedProcessAdapter,
	PairedWorker,
	resources,
	Save,
	SaveLive,
	services,
	verify,
	verifyFailure,
} from './provider-fixture.ts';

/** Register the provider conformance cases in the parent suite. */
export function registerCases() {
	describe('activity engine provider conformance', () => {
		it('keeps the only Worker pool lease until cancelled activity cleanup has joined', async () => {
			await using owner = context.create({ id: 'provider-cleanup-owner' });
			await using first = context.child(owner, { id: 'provider-cleanup-first' });
			await using second = context.child(owner, { id: 'provider-cleanup-second' });
			await using remote = resource.create(resource.implementations(), { ctx: owner, host: {} });
			const started = Promise.withResolvers<void>();
			const disposing = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			let executions = 0;
			let unfinished = 0;
			let maximum = 0;
			const implementation = activity.implement(Save, {
				async run(ctx) {
					executions++;
					unfinished++;
					maximum = Math.max(maximum, unfinished);
					ctx.defer(async () => {
						if (ctx.input.value === 'first') {
							disposing.resolve();
							await release.promise;
						}
						unfinished--;
					});
					if (ctx.input.value === 'first') {
						started.resolve();
						await context.observe(ctx.signal, new Promise<void>(() => {}));
					}
					return { stored: ctx.input.value };
				},
			});
			const servers: import('@okikio/worker/thread').WorkerServer[] = [];
			await using provider = await workers.create({
				ctx: owner,
				engine: Engine,
				activities: [Save],
				maximum: 1,
				module: new URL('file:///cleanup.ts'),
				shutdownMs: 10_000,
				create() {
					const pair = new PairedWorker();
					servers.push(
						workers.serve({ engine: Engine, implementations: [implementation], resources: remote, scope: pair.scope }),
					);
					return pair;
				},
			});
			const control: ActivityAttemptControl = { async heartbeat() {} };
			try {
				let settled = false;
				const pending = provider.run(first, attempt(first, 'first', 'first'), control).finally(() => {
					settled = true;
				});
				await started.promise;
				context.cancel(first, 'cancel first');
				await disposing.promise;
				const next = provider.run(second, attempt(second, 'second', 'second'), control);
				await new Promise<void>((resolve) => setTimeout(resolve, 0));
				expect(settled).toBe(false);
				expect(provider.stats()).toMatchObject({ leased: 1, idle: 0, waiting: 1 });
				expect(executions).toBe(1);
				release.resolve();
				expect((await pending).type).toBe('cancelled');
				expect(await next).toEqual({ type: 'success', value: { stored: 'second' } });
				expect(maximum).toBe(1);
			} finally {
				release.resolve();
				await provider[Symbol.asyncDispose]();
				await Promise.all(servers.map((server) => server[Symbol.asyncDispose]()));
			}
		});

		it('preserves permissions, effects, resources, and heartbeats through a local provider', async () => {
			await using ctx = context.create({ id: 'provider-local', clock: new context.TestClock() });
			const remote = resources(ctx);
			await using _collection = remote.collection;
			const host = services();
			const provider = local.create({
				engine: Engine,
				implementations: [SaveLive],
				resources: remote.collection,
				permission: host.checker,
				effect: host.emitter,
			});
			await verify(provider, ctx, host);
			await verifyFailure(provider, ctx, host);
			expect(remote.values).toEqual(['value']);
		});

		it('preserves the same semantics through a Worker provider and reverse calls', async () => {
			await using parent = context.create({ id: 'provider-worker-parent', clock: new context.TestClock() });
			await using remoteOwner = context.create({ id: 'provider-worker-remote', clock: new context.TestClock() });
			const remote = resources(remoteOwner);
			await using _collection = remote.collection;
			const host = services();
			const servers: import('@okikio/worker/thread').WorkerServer[] = [];
			const provider = await workers.create({
				ctx: parent,
				engine: Engine,
				activities: [Save],
				module: new URL('file:///activity-provider-test-worker.ts'),
				maximum: 1,
				permission: host.checker,
				effect: host.emitter,
				create() {
					const pair = new PairedWorker();
					servers.push(workers.serve({
						engine: Engine,
						implementations: [SaveLive],
						resources: remote.collection,
						scope: pair.scope,
					}));
					return pair;
				},
			});
			try {
				await verify(provider, parent, host);
				await verifyFailure(provider, parent, host);
				expect(remote.values).toEqual(['value']);
			} finally {
				await provider[Symbol.asyncDispose]();
				await Promise.allSettled(servers.map((server) => server[Symbol.asyncDispose]()));
			}
		});

		it('preserves the same semantics through a framed child-process provider', async () => {
			await using parent = context.create({ id: 'provider-process-parent', clock: new context.TestClock() });
			await using remoteOwner = context.create({ id: 'provider-process-remote', clock: new context.TestClock() });
			const remote = resources(remoteOwner);
			await using _collection = remote.collection;
			const adapter = new PairedProcessAdapter(remoteOwner, remote.collection);
			const host = services();
			const provider = await processes.create({
				ctx: parent,
				engine: Engine,
				activities: [Save],
				adapter,
				start: { command: 'activity-provider-test' },
				maximum: 1,
				permission: host.checker,
				effect: host.emitter,
			});
			try {
				await verify(provider, parent, host);
				await verifyFailure(provider, parent, host);
				expect(remote.values).toEqual(['value']);
			} finally {
				await provider[Symbol.asyncDispose]();
				await adapter.close();
			}
		});
	});

	it("retains thrown undefined from both providers' pool-lifetime disposal", async () => {
		await using owner = context.create({ id: 'provider-undefined-disposal' });
		let failUnlink = false;
		// No host is opened: fail only the borrowed signal's unlink during pool cleanup.
		const signal = new Proxy(owner.signal, {
			get(target, key) {
				if (key === 'removeEventListener') {
					return (...args: Parameters<AbortSignal['removeEventListener']>) => {
						target.removeEventListener(...args);
						if (failUnlink) throw undefined;
					};
				}
				const value: unknown = Reflect.get(target, key, target);
				return typeof value === 'function' ? value.bind(target) : value;
			},
		});
		const ctx: context.Context = { ...owner, signal };
		await using remote = resource.create(resource.implementations(), { ctx: owner, host: {} });
		const adapter = new PairedProcessAdapter(owner, remote);
		const workerProvider = await workers.create({
			ctx,
			engine: Engine,
			activities: [Save],
			module: new URL('file:///unused-worker.ts'),
			maximum: 1,
		});
		const processProvider = await processes.create({
			ctx,
			engine: Engine,
			activities: [Save],
			adapter,
			start: { command: 'unused-process' },
			maximum: 1,
		});
		failUnlink = true;
		const outcomes = await Promise.all(
			[workerProvider, processProvider].map((provider) =>
				provider[Symbol.asyncDispose]().then(
					() => ({ rejected: false as const }),
					(error: unknown) => ({ rejected: true as const, error }),
				)
			),
		);
		for (const outcome of outcomes) {
			expect(outcome.rejected).toBe(true);
			if (!outcome.rejected) throw new Error('Expected pool disposal rejection.');
			expect(outcome.error).toBeInstanceOf(AggregateError);
			if (!(outcome.error instanceof AggregateError)) throw new Error('Expected provider cleanup aggregate.');
			expect(outcome.error.errors).toEqual([undefined]);
		}
	});
}
