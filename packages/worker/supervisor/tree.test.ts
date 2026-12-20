import { it } from 'node:test';
import { expect } from '@std/expect';
import * as fc from 'fast-check';
import * as context from '@okikio/context';
import * as tree from '@okikio/worker/supervisor/tree';
import type { Exit, Phase, Strategy, Tree } from '@okikio/worker/supervisor/tree';

function phase(branch: Tree, expected: Phase): Promise<void> {
	const reached = Promise.withResolvers<void>();
	const subscription = branch.events.subscribe((value) => {
		if (value === expected) reached.resolve();
	});
	return reached.promise.finally(() => subscription[Symbol.dispose]());
}

/** Expose an explicit child exit and trace native ownership order without a timer. */
function fixture(size: number, unjoined?: number) {
	const calls: string[] = [];
	const exits: ((exit: Exit) => void)[] = [];
	const entries = Array.from({ length: size }, (_, index) => ({
		id: String(index),
		start() {
			calls.push('start-' + index);
			const terminal = Promise.withResolvers<Exit>();
			exits[index] = terminal.resolve;
			return {
				closed: terminal.promise,
				stop(reason?: unknown) {
					calls.push('stop-' + index);
					if (index === unjoined) return Promise.reject(new Error('Native stop unconfirmed'));
					terminal.resolve({ status: 'stopped', reason });
					return Promise.resolve();
				},
			};
		},
	}));
	return { entries, calls, exit: (index: number) => exits[index]!({ status: 'stopped', reason: 'child exited' }) };
}

it('joins affected children in reverse order before replacing them in startup order', { timeout: 10_000 }, async () => {
	await fc.assert(
		fc.asyncProperty(
			fc.integer({ min: 1, max: 12 }),
			fc.nat(),
			fc.constantFrom<Strategy>('one_for_one', 'one_for_all', 'rest_for_one'),
			async (size, pick, strategy) => {
				await using ctx = context.create({ id: 'order' });
				const { entries, calls, exit } = fixture(size);
				const failed = pick % size;
				await using branch = tree.create(ctx, entries, { strategy });
				await branch.ready;
				const started = entries.map(({ id }) => 'start-' + id);
				expect(calls).toEqual(started);
				const recovered = phase(branch, 'ready');
				exit(failed);
				await recovered;
				const affected = strategy === 'one_for_one'
					? [entries[failed]!]
					: strategy === 'one_for_all'
					? entries
					: entries.slice(failed);
				expect(calls.slice(size)).toEqual([
					...affected.toReversed().map(({ id }) => 'stop-' + id),
					...affected.map(({ id }) => 'start-' + id),
				]);
				await branch.stop();
				expect(calls.slice(-size)).toEqual(entries.toReversed().map(({ id }) => 'stop-' + id));
			},
		),
		{ numRuns: 40, seed: 0x0a21 },
	);
});

it('replaces an exhausted nested branch from its parent', async () => {
	await using ctx = context.create({ id: 'nested' });
	let inner = fixture(1);
	let generations = 0;
	await using parent = tree.create(ctx, [{
		id: 'inner',
		async start() {
			generations++;
			inner = fixture(1);
			const branch = tree.create(ctx, inner.entries, { maximumRestarts: 0 });
			try {
				await branch.ready;
				return branch;
			} catch (error) {
				await branch.stop(error);
				throw error;
			}
		},
	}]);
	await parent.ready;
	const recovered = phase(parent, 'ready');
	inner.exit(0);
	await recovered;
	expect(generations).toBe(2);
});

it('permits a later restart outside the sliding window and exhausts a burst inside it', async () => {
	const clock = new context.TestClock();
	await using ctx = context.create({ id: 'budget', clock });
	const { entries, exit } = fixture(1);
	await using branch = tree.create(ctx, entries, { maximumRestarts: 1, withinMs: 500 });
	await branch.ready;
	let ready = phase(branch, 'ready');
	exit(0);
	await ready;
	clock.advance({ milliseconds: 500 });
	ready = phase(branch, 'ready');
	exit(0);
	await ready;
	exit(0);
	expect(await branch.closed).toEqual({ status: 'exhausted', reason: 'child exited' });
});

it('joins unaffected siblings and closes without replacement when cleanup fails', async () => {
	await using ctx = context.create({ id: 'cleanup' });
	const { entries, calls, exit } = fixture(3, 1);
	const branch = tree.create(ctx, entries, { strategy: 'one_for_all' });
	await branch.ready;
	exit(1);
	expect(await branch.closed).toMatchObject({ status: 'failed' });
	expect(calls).toEqual(['start-0', 'start-1', 'start-2', 'stop-2', 'stop-1', 'stop-0']);
});

it('joins a child delivered after stop and never starts its later sibling', async () => {
	await using ctx = context.create({ id: 'late-start' });
	const entered = Promise.withResolvers<AbortSignal>();
	const release = Promise.withResolvers<void>();
	const delegate = fixture(2);
	const branch = tree.create(
		ctx,
		delegate.entries.map((entry, index) =>
			index === 0
				? {
					...entry,
					async start(signal) {
						entered.resolve(signal);
						await release.promise;
						return entry.start();
					},
				}
				: entry
		),
	);
	const signal = await entered.promise;
	const stopped = branch.stop('shutdown');
	expect(signal.aborted).toBe(true);
	release.resolve();
	await stopped;
	expect(delegate.calls).toEqual(['start-0', 'stop-0']);
	expect(await branch.closed).toEqual({ status: 'stopped', reason: 'shutdown' });
});

it('retries failed startup before starting a later dependent child', async () => {
	await using ctx = context.create({ id: 'startup' });
	const { entries, calls } = fixture(3);
	let attempts = 0;
	await using branch = tree.create(
		ctx,
		entries.map((entry, index) =>
			index === 1
				? {
					...entry,
					start() {
						if (++attempts === 1) throw new Error('startup failed');
						return entry.start();
					},
				}
				: entry
		),
		{ strategy: 'rest_for_one' },
	);
	await branch.ready;
	// The earlier healthy child stays live. No later child starts until its dependency opens.
	expect(calls).toEqual(['start-0', 'start-1', 'start-2']);
	await branch.stop();
	expect(calls.slice(-3)).toEqual(['stop-2', 'stop-1', 'stop-0']);
});
