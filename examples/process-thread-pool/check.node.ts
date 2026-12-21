/** Drive real subprocess and thread lifetimes without a database or timed work. */
import { rejects } from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { it } from 'node:test';
import { expect } from '@std/expect';
import fc from 'fast-check';
import * as context from '@okikio/context';
import { open, waitFor } from './client.ts';
import type { Request } from './protocol.ts';
import { queryCycles } from './rounds.ts';

it('grows, shrinks and drains a real subprocess thread pool', { timeout: 20_000 }, async () => {
	await using owner = context.create({ id: 'pool-lifecycle', signal: AbortSignal.timeout(15_000) });
	await using child = await open(owner);
	const send = (request: Request) => child.transport.request(owner, request);
	const status = () => send({ type: 'status' });
	const first = send({ type: 'plan', input: { quantity: 3 }, hold: 'first' });
	void first.catch(() => {});
	await waitFor(owner, child.transport, (value) => value.held === 1);
	expect(await send({ type: 'plan', input: { quantity: 1 } })).toEqual({ type: 'busy' });
	expect(await send({ type: 'resize', limit: 2 })).toEqual({ type: 'resized', limit: 2 });
	const second = send({ type: 'plan', input: { quantity: 2 }, hold: 'second' });
	void second.catch(() => {});
	expect(await waitFor(owner, child.transport, (value) => value.held === 2)).toMatchObject({ threads: 2, active: 2 });

	const shrink = send({ type: 'resize', limit: 1 });
	void shrink.catch(() => {});
	await waitFor(owner, child.transport, (value) => value.mode === 'resizing');
	expect(await send({ type: 'plan', input: { quantity: 1 } })).toEqual({ type: 'busy' });
	await send({ type: 'release', hold: 'first' });
	await send({ type: 'release', hold: 'second' });
	const plans = await Promise.all([first, second]);
	expect(plans.map((reply) => reply.type === 'planned' && reply.plan.boxes)).toEqual([2, 1]);
	const threadIds = plans.map((reply) => {
		if (reply.type !== 'planned') throw new Error('An accepted plan did not finish.');
		expect(reply.plan.pid).toBe(child.handle.pid);
		expect(reply.plan.pid).not.toBe(process.pid);
		expect(reply.plan.thread).toBeGreaterThan(0);
		return reply.plan.thread;
	});
	expect(new Set(threadIds).size).toBe(2);
	expect(await shrink).toEqual({ type: 'resized', limit: 1 });
	expect(await status()).toMatchObject({ mode: 'ready', threads: 1, active: 0 });

	const last = send({ type: 'plan', input: { quantity: 4 }, hold: 'last' });
	void last.catch(() => {});
	await waitFor(owner, child.transport, (value) => value.held === 1);
	const drain = send({ type: 'drain' });
	void drain.catch(() => {});
	expect(await waitFor(owner, child.transport, (value) => value.mode === 'draining')).toMatchObject({
		active: 1,
		threads: 1,
	});
	expect(await send({ type: 'plan', input: { quantity: 1 } })).toEqual({ type: 'busy' });
	await send({ type: 'release', hold: 'last' });
	expect(await last).toMatchObject({ type: 'planned', plan: { boxes: 2 } });
	expect(await drain).toEqual({ type: 'drained' });
	expect(await status()).toMatchObject({ active: 0, threads: 0 });
	await child.transport.close();
	expect(await child.handle.wait()).toMatchObject({ code: 0 });
});

it('loses an in-flight plan with its process and runs it again on a replacement', { timeout: 20_000 }, async () => {
	await using owner = context.create({ id: 'pool-restart', signal: AbortSignal.timeout(15_000) });
	await using original = await open(owner);
	const input = { quantity: 3 };
	const pending = original.transport.request(owner, { type: 'plan', input, hold: 'before-work' });
	const failure = rejects(pending);
	void failure.catch(() => {});
	await waitFor(owner, original.transport, (value) => value.held === 1);
	original.handle.signal('SIGKILL');
	expect(await original.handle.wait()).toMatchObject({ signal: 'SIGKILL' });
	await failure;

	await using replacement = await open(owner);
	expect(replacement.handle.pid).not.toBe(original.handle.pid);
	expect(await replacement.transport.request(owner, { type: 'plan', input })).toMatchObject({
		type: 'planned',
		plan: { pid: replacement.handle.pid, boxes: 2 },
	});
});

it('counts two completed SQL cycles across arbitrary TCP frame splits and ignores startup', () => {
	// Each ReadyForQuery has a four-byte length plus a one-byte transaction status.
	const ready = Buffer.from([90, 0, 0, 0, 5, 73]);
	const command = Buffer.from([67, 0, 0, 0, 6, 90, 0]);
	const replies = Buffer.concat([ready, command, ready, command, ready]);
	fc.assert(fc.property(fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 30 }), (sizes) => {
		let complete = 0;
		const feed = queryCycles(() => complete++);
		let offset = 0;
		for (const size of sizes) {
			feed(replies.subarray(offset, offset + size));
			offset += size;
		}
		feed(replies.subarray(offset));
		expect(complete).toBe(2);
	}));
});
