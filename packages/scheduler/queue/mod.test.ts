import { expect } from '@std/expect';
import { describe, it } from 'node:test';

import * as context from '@okikio/context';
import * as queue from './mod.ts';

function ids(...values: string[]): () => string {
	let index = 0;
	return () => values[index++] ?? `generated-${index}`;
}

describe('memory queue', () => {
	it('uses the normal claim and result lifecycle on a local queue', async () => {
		await using jobs = queue.local<number, number>({ capacity: 1 });
		const ref = await jobs.add(2);
		await expect(jobs.add(3)).rejects.toThrow();
		const attempt = await jobs.take();
		if (!attempt) throw new Error('Expected one queued item.');
		await attempt.complete(attempt.value * 3);
		expect(await jobs.result(ref)).toBe(6);
	});

	it('claims, renews and completes without reading an ambient Temporal provider', async () => {
		const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Temporal');
		Object.defineProperty(globalThis, 'Temporal', {
			configurable: true,
			get() {
				throw new Error('Queue must use its imported time provider.');
			},
		});
		try {
			const clock = new context.TestClock();
			await using owner = context.create({ id: 'queue-local-time', clock });
			await using jobs = queue.memory<number, number>({ clock });
			const ref = await jobs.add(owner, 21);
			const claim = (await jobs.claim(owner, { duration: 'PT1S' }))[0]!;
			const renewed = await jobs.renew(owner, claim, 'PT2S');
			await jobs.complete(owner, renewed, 42);
			expect(await jobs.result(owner, ref)).toBe(42);
		} finally {
			if (descriptor === undefined) Reflect.deleteProperty(globalThis, 'Temporal');
			else Object.defineProperty(globalThis, 'Temporal', descriptor);
		}
	});
	it('wraps the claimed-work queue in a FIFO-friendly one-at-a-time API', async () => {
		const clock = new context.TestClock();
		await using claimed = queue.memory<string, string>({ clock, id: ids('item-1', 'item-2', 'claim-1', 'claim-2') });
		await using jobs = queue.fifo(claimed, { id: 'fifo-basic', clock, owner: 'task-a' });

		const first = await jobs.add('first');
		await jobs.add('second');
		const taken = await jobs.take({ duration: { seconds: 30 } });
		expect(taken?.value).toBe('first');
		await taken?.complete('done');
		expect(await jobs.result(first)).toBe('done');
	});

	it('renews and recovers FIFO-friendly taken items through the underlying claim rules', async () => {
		const clock = new context.TestClock();
		await using claimed = queue.memory<string, string>({ clock, id: ids('item', 'claim-1', 'claim-2') });
		await using jobs = queue.fifo(claimed, { id: 'fifo-recovery', clock });

		const ref = await jobs.add('value');
		const first = await jobs.take({ duration: { seconds: 5 } });
		const renewed = await first?.renew({ seconds: 20 });
		expect(renewed?.expiresAt.toString()).toBe(clock.now().add({ seconds: 20 }).toString());
		await renewed?.retry({ delay: { seconds: 10 } });
		expect(await jobs.take()).toBeUndefined();

		clock.advance({ seconds: 10 });
		const second = await jobs.take({ duration: { seconds: 5 } });
		expect(second?.attempt).toBe(2);
		await second?.complete('recovered');
		expect(await jobs.result(ref)).toBe('recovered');
	});

	it('claims by priority, preserves FIFO ties, and completes exact claims', async () => {
		const clock = new context.TestClock();
		await using ctx = context.create({ id: 'queue-owner', clock });
		await using jobs = queue.memory<string, string>({
			clock,
			id: ids('item-1', 'item-2', 'item-3', 'claim-1', 'claim-2', 'claim-3'),
		});
		const first = await jobs.add(ctx, 'first', { priority: 1 });
		await jobs.add(ctx, 'second', { priority: 2 });
		await jobs.add(ctx, 'third', { priority: 2 });
		const claims = await jobs.claim(ctx, { limit: 3, owner: 'host-1', duration: { minutes: 1 } });
		expect(claims.map((claim) => claim.value)).toEqual(['second', 'third', 'first']);
		await jobs.complete(ctx, claims[2]!, 'complete');
		expect(await jobs.result(ctx, first)).toBe('complete');
		expect(await jobs.stats()).toMatchObject({ queued: 0, claimed: 2, completed: 1 });
	});

	it('claims one exact logical reference without taking unrelated queued work', async () => {
		const clock = new context.TestClock();
		await using ctx = context.create({ id: 'queue-specific-ref', clock });
		await using jobs = queue.memory<string, string>({ clock, id: ids('first', 'second', 'claim') });
		const first = await jobs.add(ctx, 'first');
		const second = await jobs.add(ctx, 'second');
		const claims = await jobs.claim(ctx, { ref: second, owner: 'scheduler', limit: 1, duration: { seconds: 30 } });
		expect(claims.map((claim) => claim.value)).toEqual(['second']);
		await expect(jobs.claim(ctx, { ref: first, owner: 'scheduler', limit: 2 })).rejects.toThrow(TypeError);
		await jobs.complete(ctx, claims[0]!, 'done');
		expect((await jobs.claim(ctx))[0]?.value).toBe('first');
	});

	it('waits for one exact item without taking ownership or holding unrelated work', async () => {
		const clock = new context.TestClock();
		await using ctx = context.create({ id: 'queue-ready-wait', clock });
		await using jobs = queue.memory<string, string>({
			clock,
			id: ids('delayed', 'other', 'other-claim', 'delayed-claim'),
		});
		const delayed = await jobs.add(ctx, 'delayed', { availableAt: clock.now().add({ milliseconds: 15 }) });
		await jobs.add(ctx, 'other');
		const waiting = jobs.wait(ctx, delayed);
		const other = (await jobs.claim(ctx, { owner: 'other-owner' }))[0]!;
		expect(other.value).toBe('other');
		clock.advance({ milliseconds: 15 });
		expect(await waiting).toBe('claimable');
		const claim = (await jobs.claim(ctx, { ref: delayed, owner: 'scheduler' }))[0]!;
		expect(claim.value).toBe('delayed');
		await jobs.complete(ctx, claim, 'done');
		expect(await jobs.wait(ctx, delayed)).toBe('terminal');
	});

	it('deduplicates explicit keys and enforces active capacity', async () => {
		await using ctx = context.create({ id: 'queue-capacity', clock: new context.TestClock() });
		await using jobs = queue.memory<string, string>({ capacity: 1, id: ids('item-1') });
		const first = await jobs.add(ctx, 'first', { key: 'same' });
		const duplicate = await jobs.add(ctx, 'ignored', { key: 'same' });
		expect(duplicate).toEqual(first);
		await expect(jobs.add(ctx, 'second')).rejects.toThrow(queue.QueueCapacityError);
	});

	it('rejects stale completion after claim expiry and allows recovery', async () => {
		const clock = new context.TestClock();
		await using ctx = context.create({ id: 'queue-expiry', clock });
		await using jobs = queue.memory<string, string>({ clock, id: ids('item', 'claim-1', 'claim-2') });
		await jobs.add(ctx, 'value');
		const first = (await jobs.claim(ctx, { duration: { seconds: 5 } }))[0]!;
		clock.advance({ seconds: 6 });
		const second = (await jobs.claim(ctx, { duration: { seconds: 5 }, owner: 'recovery' }))[0]!;
		expect(second.attempt).toBe(2);
		await expect(jobs.complete(ctx, first, 'stale')).rejects.toThrow(queue.StaleClaimError);
		await expect(jobs.cancel(ctx, first, 'stale cancellation')).rejects.toThrow(queue.StaleClaimError);
		await jobs.complete(ctx, second, 'recovered');
		expect(await jobs.result(ctx, { id: first.itemId })).toBe('recovered');
	});

	it('retries with delayed availability and renews exact ownership', async () => {
		const clock = new context.TestClock();
		await using ctx = context.create({ id: 'queue-retry', clock });
		await using jobs = queue.memory<string, string>({ clock, id: ids('item', 'claim-1', 'claim-2') });
		await jobs.add(ctx, 'value');
		const first = (await jobs.claim(ctx, { duration: { seconds: 5 } }))[0]!;
		const renewed = await jobs.renew(ctx, first, { seconds: 20 });
		expect(renewed.expiresAt.toString()).toBe(clock.now().add({ seconds: 20 }).toString());
		await jobs.retry(ctx, renewed, { delay: { seconds: 10 } });
		expect(await jobs.claim(ctx)).toEqual([]);
		clock.advance({ seconds: 10 });
		const second = (await jobs.claim(ctx))[0]!;
		expect(second.attempt).toBe(2);
	});

	it('surfaces encoded failures and cancellation to result waiters', async () => {
		await using ctx = context.create({ id: 'queue-results', clock: new context.TestClock() });
		await using jobs = queue.memory<string, string>({ id: ids('failed-item', 'claim', 'cancelled-item') });
		const failedRef = await jobs.add(ctx, 'failed');
		const failedClaim = (await jobs.claim(ctx))[0]!;
		await jobs.fail(ctx, failedClaim, { id: 'test.failure', data: {}, message: 'failed intentionally' });
		await expect(jobs.result(ctx, failedRef)).rejects.toThrow(queue.QueueItemFailedError);
		const cancelledRef = await jobs.add(ctx, 'cancelled');
		await jobs.cancel(ctx, cancelledRef, 'not needed');
		await expect(jobs.result(ctx, cancelledRef)).rejects.toThrow(queue.QueueItemCancelledError);
	});

	it('preserves an explicit null reason when an active claim wait is cancelled', async () => {
		await using ctx = context.create({ id: 'queue-null-cancellation' });
		await using jobs = queue.memory<string, string>();
		const terminal = Promise.allSettled([jobs.claim(ctx, { wait: true })]);
		context.cancel(ctx, null);
		const result = (await terminal)[0]!;
		expect(result.status).toBe('rejected');
		if (result.status === 'rejected') expect(result.reason).toBe(null);
		expect((await jobs.stats()).waitingClaims).toBe(0);
	});

	it('removes cancelled claim waiters and wakes waiters on close', async () => {
		const controller = new AbortController();
		await using ctx = context.create({ id: 'queue-wait', signal: controller.signal, clock: new context.TestClock() });
		await using jobs = queue.memory<string, string>();
		const waiting = jobs.claim(ctx, { wait: true });
		controller.abort('stop waiting');
		await expect(waiting).rejects.toBe('stop waiting');
		expect((await jobs.stats()).waitingClaims).toBe(0);

		await using closeCtx = context.create({ id: 'queue-close', clock: new context.TestClock() });
		const closing = jobs.claim(closeCtx, { wait: true });
		await jobs.close('shutdown');
		await expect(closing).rejects.toThrow(queue.QueueClosedError);
	});

	it('wakes waiting claims when delayed work becomes available and when ownership expires', async () => {
		const clock = new context.TestClock();
		await using ctx = context.create({ id: 'queue-time-wake', clock });
		await using jobs = queue.memory<string, string>({
			clock,
			id: ids('delayed-item', 'delayed-claim', 'expired-item', 'first-claim', 'recovery-claim'),
		});
		await jobs.add(ctx, 'delayed', { availableAt: clock.now().add({ milliseconds: 10 }) });
		let delayedReady = false;
		const delayedWaiting = jobs.claim(ctx, { wait: true, duration: { milliseconds: 20 } }).then((claims) => {
			delayedReady = true;
			return claims;
		});
		await Promise.resolve();
		expect(delayedReady).toBe(false);
		clock.advance({ milliseconds: 10 });
		const delayed = await delayedWaiting;
		expect(delayed[0]?.value).toBe('delayed');
		await jobs.complete(ctx, delayed[0]!, 'done');

		await jobs.add(ctx, 'expires');
		const first = (await jobs.claim(ctx, { duration: { milliseconds: 10 } }))[0]!;
		const recoveryWaiting = jobs.claim(ctx, { wait: true, owner: 'recovery', duration: { milliseconds: 20 } });
		clock.advance({ milliseconds: 10 });
		const recovered = await recoveryWaiting;
		expect(recovered[0]?.itemId).toBe(first.itemId);
		expect(recovered[0]?.attempt).toBe(2);
	});

	it('suspends fractional availability and expiry waits instead of spinning within one clock millisecond', async () => {
		const logical = new context.TestClock('2026-08-05T00:00:00.000100Z');
		const waits: number[] = [];
		const clock: context.Clock = {
			now: () => logical.now(),
			sleep: (milliseconds, signal) => {
				waits.push(milliseconds);
				return logical.sleep(milliseconds, signal);
			},
		};
		const controller = new AbortController();
		await using ctx = context.create({ id: 'queue-fractional-wake', clock, signal: controller.signal });
		await using jobs = queue.memory<string, string>({ clock, id: ids('item', 'first-claim', 'recovery-claim') });
		const ref = await jobs.add(ctx, 'delayed', { availableAt: clock.now().add({ nanoseconds: 1 }) });
		const available = jobs.wait(ctx, ref);
		const claimed = jobs.claim(ctx, { ref, wait: true, duration: { nanoseconds: 1 } });
		const readiness = Promise.allSettled([available, claimed]);
		let recoveryFinished: Promise<unknown> | undefined;
		try {
			expect(waits.length).toBeGreaterThan(0);
			expect(waits.every((milliseconds) => milliseconds > 0 && milliseconds <= 2_147_483_647)).toBe(true);
			expect(await jobs.claim(ctx, { ref })).toEqual([]);
			logical.advance({ milliseconds: 1 });
			expect(await available).toBe('claimable');
			const first = (await claimed)[0]!;
			expect(first.value).toBe('delayed');
			const recovery = jobs.claim(ctx, { ref, wait: true, owner: 'recovery' });
			recoveryFinished = Promise.allSettled([recovery]);
			expect(waits.every((milliseconds) => milliseconds > 0 && milliseconds <= 2_147_483_647)).toBe(true);
			logical.advance({ milliseconds: 1 });
			const recovered = (await recovery)[0]!;
			expect(recovered.itemId).toBe(first.itemId);
			expect(recovered.attempt).toBe(2);
			await jobs.complete(ctx, recovered, 'done');
		} finally {
			controller.abort('fractional wait test finished');
			await readiness;
			await recoveryFinished;
		}
	});

	it('rejects invalid claim and retry timing instead of creating immediately stale ownership', async () => {
		await using ctx = context.create({ id: 'queue-invalid-duration', clock: new context.TestClock() });
		expect(() => queue.memory<string, string>({ defaultClaimDuration: {} })).toThrow(
			TypeError,
		);
		await using jobs = queue.memory<string, string>({ id: ids('item', 'claim') });
		await jobs.add(ctx, 'value');
		await expect(jobs.claim(ctx, { duration: {} })).rejects.toThrow(TypeError);
		const claim = (await jobs.claim(ctx))[0]!;
		await expect(jobs.renew(ctx, claim, {})).rejects.toThrow(TypeError);
		await expect(jobs.retry(ctx, claim, { delay: { seconds: 1 }, availableAt: ctx.clock.now() })).rejects.toThrow(
			TypeError,
		);
	});

	it('keeps the first input authoritative when a producer reuses one idempotency key', async () => {
		await using ctx = context.create({ id: 'queue-key-input', clock: new context.TestClock() });
		await using jobs = queue.memory<string, string>({ id: ids('item', 'claim') });
		const first = await jobs.add(ctx, 'original', { key: 'report:1' });
		const duplicate = await jobs.add(ctx, 'replacement', { key: 'report:1' });
		expect(duplicate).toEqual(first);
		const claim = (await jobs.claim(ctx, { ref: first }))[0]!;
		expect(claim.value).toBe('original');
	});

	it('keeps a key attached to its terminal item for idempotent result retrieval', async () => {
		await using ctx = context.create({ id: 'queue-terminal-key', clock: new context.TestClock() });
		await using jobs = queue.memory<string, string>({ id: ids('item', 'claim') });
		const first = await jobs.add(ctx, 'original', { key: 'import-1' });
		const claim = (await jobs.claim(ctx))[0]!;
		await jobs.complete(ctx, claim, 'stored result');
		const duplicate = await jobs.add(ctx, 'replacement', { key: 'import-1' });
		expect(duplicate).toEqual(first);
		expect(await jobs.result(ctx, duplicate)).toBe('stored result');
	});
});

describe('bounded terminal history', () => {
	it('keeps active work and waiting results while expiring terminal keys', async () => {
		const clock = new context.TestClock();
		await using ctx = context.create({ id: 'retention', clock });
		await using jobs = queue.memory<string, string>({ clock, retention: { limit: 1, duration: { seconds: 2 } } });
		const first = await jobs.add(ctx, 'first', { key: 'first-key' });
		const waiting = jobs.result(ctx, first);
		const firstClaim = (await jobs.claim(ctx))[0]!;
		await jobs.complete(ctx, firstClaim, 'first-done');
		const second = await jobs.add(ctx, 'second');
		await jobs.complete(ctx, (await jobs.claim(ctx))[0]!, 'second-done');
		expect(await waiting).toBe('first-done');
		await expect(jobs.result(ctx, first)).rejects.toThrow(queue.QueueItemNotFoundError);
		expect((await jobs.stats()).completed).toBe(1);
		const replacement = await jobs.add(ctx, 'new first', { key: 'first-key' });
		expect(replacement.id).not.toBe(first.id);
		clock.advance({ seconds: 3 });
		expect(await jobs.prune()).toEqual({ deleted: 1, more: false });
		expect((await jobs.stats()).queued).toBe(1);
		await expect(jobs.result(ctx, second)).rejects.toThrow(queue.QueueItemNotFoundError);
	});
	it('uses explicit bounded maintenance and rejects invalid retention', async () => {
		expect(() => queue.memory({ retention: { limit: 0 } })).toThrow(RangeError);
		expect(() => queue.memory({ retention: { duration: { months: 1 } } })).toThrow(RangeError);
		await using jobs = queue.memory();
		await expect(jobs.prune({ limit: 1001 })).rejects.toThrow(RangeError);
	});
});
