import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { asyncDispose } from '@okikio/dispose';
import * as stores from '@okikio/storage/state';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import * as state from '../mod.ts';
import { gate } from './persistent-fixture.ts';

/** Register the persistent admission cases in the parent suite. */
export function registerCases() {
	describe('bounded admission and cancellation', () => {
		it('releases capacity before resolving or rejecting each completed operation', async () => {
			await using cell = await state.open({
				store: stores.memory(),
				contract: 'count.v1',
				value: schema.number(),
				initial: () => 0,
				maximumPending: 1,
			});
			await cell.set(1);
			await cell.update((value) => value + 1);
			await expect(cell.update(() => {
				throw null;
			})).rejects.toBe(null);
			await cell.set(3);
			await cell.reload();
			expect(cell.reader.get()).toBe(3);
		});

		it('skips an immediately admitted updater cancelled before its first turn and starts the next one', async () => {
			await using cell = await state.open({
				store: stores.memory(),
				contract: 'count.v1',
				value: schema.number(),
				initial: () => 0,
			});
			const controller = new AbortController();
			let calls = 0;
			const first = cell.update(() => ++calls, { signal: controller.signal });
			const next = cell.update((value) => value + 2);
			controller.abort('skip');
			await expect(first).rejects.toBe('skip');
			await next;
			expect(calls).toBe(0);
			expect(cell.reader.get()).toBe(2);
		});

		it('bounds pending work and promptly removes a canceled waiting updater', async () => {
			const backing = stores.memory();
			const entered = gate(), release = gate();
			const store: state.Store = {
				...backing,
				async save(snapshot, options) {
					if (options.expectedVersion !== undefined) {
						entered.resolve();
						await release.promise;
					}
					return await backing.save(snapshot, options);
				},
			};
			await using cell = await state.open({
				store,
				contract: 'count.v1',
				value: schema.number(),
				initial: () => 0,
				maximumPending: 2,
			});
			const first = cell.set(1);
			await entered.promise;
			const controller = new AbortController();
			let invoked = false;
			const waiting = cell.update((value) => {
				invoked = true;
				return value + 1;
			}, { signal: controller.signal });
			const stopped = expect(waiting).rejects.toBe('waiting canceled');
			await expect(cell.set(9)).rejects.toBeInstanceOf(RangeError);
			controller.abort('waiting canceled');
			await stopped;
			const next = cell.update((value) => value + 1);
			release.resolve();
			await Promise.all([first, next]);
			expect(invoked).toBe(false);
			expect(cell.reader.get()).toBe(2);
		});

		it('leaves a cell usable when cancellation happens during encoding before save starts', async () => {
			const entered = gate(), release = gate();
			let delay = false, saves = 0;
			const value = codec.define({
				decode: schema.number(),
				encode: schema.defineAsync(async (input) => {
					if (delay) {
						entered.resolve();
						await release.promise;
					}
					return schema.number().parse(input);
				}),
			});
			const backing = stores.memory();
			const store: state.Store = {
				...backing,
				async save(snapshot, options) {
					saves++;
					return await backing.save(snapshot, options);
				},
			};
			await using cell = await state.open({ store, contract: 'count.v1', value, initial: () => 0 });
			delay = true;
			const controller = new AbortController();
			const pending = cell.set(1, { signal: controller.signal });
			const stopped = expect(pending).rejects.toBe(null);
			await entered.promise;
			controller.abort(null);
			release.resolve();
			await stopped;
			expect(saves).toBe(1);
			expect(cell.needsReload).toBe(false);
			expect(cell.reader.get()).toBe(0);
			delay = false;
			await cell.set(2);
			expect(saves).toBe(2);
		});
	});

	describe('disposal and late acknowledgement', () => {
		it('joins an uncooperative save and suppresses its late publication after disposal', async () => {
			const backing = stores.memory();
			const entered = gate(), release = gate();
			let reentered: Promise<void> | undefined;
			let borrowedDisposals = 0;
			const store = {
				...backing,
				[asyncDispose]: async () => {
					borrowedDisposals++;
				},
				async save(snapshot: state.SnapshotType, options: state.SaveOptions) {
					if (options.expectedVersion !== undefined) {
						options.signal?.addEventListener('abort', () => {
							reentered = cell[asyncDispose]();
						}, { once: true });
						entered.resolve();
						await release.promise;
					}
					return await backing.save(snapshot, { expectedVersion: options.expectedVersion });
				},
			};
			const cell: state.StoredCell<number> = await state.open({
				store,
				contract: 'count.v1',
				value: schema.number(),
				initial: () => 0,
			});
			const seen: number[] = [];
			let completed = 0;
			using _observer = cell.reader.changes.subscribe({
				next: ({ value }) => seen.push(value),
				complete: () => completed++,
			});
			const pending = cell.set(1).catch((error: unknown) => error);
			await entered.promise;
			const closing = cell[asyncDispose]();
			expect(reentered).toBe(closing);
			expect(cell[asyncDispose]()).toBe(closing);
			expect(cell.closed).toBe(true);
			let joined = false;
			void closing.then(() => {
				joined = true;
			});
			await Promise.resolve();
			expect(joined).toBe(false);
			release.resolve();
			const error = await pending;
			expect(error).toBeInstanceOf(state.CommitError);
			if (!(error instanceof state.CommitError)) throw error;
			expect(error.outcome).toBe('committed');
			await closing;
			expect(completed).toBe(1);
			expect(seen).toEqual([]);
			expect(cell.reader.get()).toBe(0);
			expect((await backing.load())?.value).toBe(1);
			expect(borrowedDisposals).toBe(0);
		});

		it('completes every observation and joins active I/O before rejecting a cleanup failure', async () => {
			const backing = stores.memory();
			const entered = gate(), release = gate();
			const store: state.Store = {
				...backing,
				async save(snapshot, options) {
					if (options.expectedVersion !== undefined) {
						entered.resolve();
						await release.promise;
					}
					return await backing.save(snapshot, { expectedVersion: options.expectedVersion });
				},
			};
			const cell = await state.open({ store, contract: 'count.v1', value: schema.number(), initial: () => 0 });
			const controller = new AbortController();
			const failure = new Error('unlink failed after removal');
			const remove = controller.signal.removeEventListener.bind(controller.signal);
			Object.defineProperty(controller.signal, 'removeEventListener', {
				value: (...args: Parameters<AbortSignal['removeEventListener']>) => {
					remove(...args);
					throw failure;
				},
			});
			const first = cell.reader.subscribe(() => {}, { signal: controller.signal });
			const second = cell.reader.subscribe(() => {});
			let completed = 0;
			const observable = cell.reader.changes.subscribe({ complete: () => completed++ });
			const writing = cell.set(1).catch((error: unknown) => error);
			await entered.promise;
			const closing = cell[asyncDispose]();
			let settled = false;
			const result = closing.then(() => {
				settled = true;
			}, (error: unknown) => {
				settled = true;
				return error;
			});
			try {
				expect(cell[asyncDispose]()).toBe(closing);
				expect(cell.closed && first.closed && second.closed && observable.closed).toBe(true);
				expect(completed).toBe(1);
				await Promise.resolve();
				expect(settled).toBe(false);
			} finally {
				release.resolve();
			}
			expect(await writing).toBeInstanceOf(state.CommitError);
			expect(await result).toBe(failure);
			expect((await backing.load())?.value).toBe(1);
			expect(cell.reader.get()).toBe(0);
		});

		it('checks disposal again between storage acknowledgement and the publishing continuation', async () => {
			const backing = stores.memory();
			let closing: Promise<void> | undefined;
			const store: state.Store = {
				...backing,
				async save(snapshot, options) {
					const result = await backing.save(snapshot, options);
					if (options.expectedVersion !== undefined) {
						queueMicrotask(() =>
							queueMicrotask(() => {
								closing = cell[asyncDispose]();
							})
						);
					}
					return result;
				},
			};
			const cell: state.StoredCell<number> = await state.open({
				store,
				contract: 'count.v1',
				value: schema.number(),
				initial: () => 0,
			});
			const seen: number[] = [];
			using _observer = cell.reader.subscribe(({ value }) => seen.push(value));
			await expect(cell.set(1)).rejects.toBeInstanceOf(state.CommitError);
			await closing;
			expect(seen).toEqual([]);
			expect(cell.reader.get()).toBe(0);
			expect((await backing.load())?.value).toBe(1);
		});

		it('reports an acknowledged initial write when cancellation wins before open can return', async () => {
			const backing = stores.memory();
			const controller = new AbortController();
			const store: state.Store = {
				...backing,
				async save(snapshot, options) {
					const result = await backing.save(snapshot, options);
					queueMicrotask(() => queueMicrotask(() => controller.abort('open canceled')));
					return result;
				},
			};
			const error: unknown = await state.open({
				store,
				contract: 'count.v1',
				value: schema.number(),
				initial: () => 1,
				signal: controller.signal,
			}).catch((error: unknown) => error);
			expect(error).toBeInstanceOf(state.CommitError);
			if (!(error instanceof state.CommitError)) throw error;
			expect(error.outcome).toBe('committed');
			expect(error.cause).toBe('open canceled');
			expect((await backing.load())?.value).toBe(1);
		});
	});
}
