import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import process from 'node:process';
import * as context from '@okikio/context';
import * as usage from './mod.ts';

const v2 = fileURLToPath(new URL('./fixtures/v2/', import.meta.url));
/** Deno 2 grants /proc only with --allow-all, and existsSync throws without it; treat that as not readable. */
function readable(path: string): boolean {
	try {
		return existsSync(path);
	} catch {
		return false;
	}
}
const linux = process.platform === 'linux' && readable('/proc/self/stat');

describe('@okikio/runtime/usage', () => {
	it('reads a recorded cgroup with namespace network counters', async () => {
		const reading = await usage.read({ cgroup: true }, { root: v2, now: () => '2026-01-01T00:00:00Z' });
		expect(reading.scope).toBe('cgroup');
		expect(reading.cpu.throttledNs).toBe(35_000_000n);
		expect(reading.net).toEqual({ scope: 'namespace', rxBytes: 18_446_744_073_709_552_000n, txBytes: 67_536n });
	});

	it('marks a process reading as having no throttled time', async () => {
		const reading = await usage.read({ pid: 'self' }, { root: v2 });
		expect(reading.cpu.throttledNs).toBe('unavailable');
		expect(reading.memory.currentBytes).toBe(reading.memory.rssBytes);
	});

	it('gives unavailable counters instead of throwing when reads are denied', async () => {
		const reading = await usage.read({ pid: 'self' });
		for (const value of [reading.cpu.userNs, reading.memory.rssBytes, reading.net.rxBytes]) {
			expect(typeof value === 'bigint' || value === 'unavailable').toBe(true);
		}
	});

	it('gives every counter as unavailable when the files are absent', async () => {
		const reading = await usage.read({ pid: 4_000_000 }, { root: v2 });
		expect(reading.cpu.userNs).toBe('unavailable');
		expect(reading.net.rxBytes).toBe('unavailable');
		await expect(usage.read({ pid: 0 })).rejects.toThrow(RangeError);
	});

	it('subtracts counters and reports a counter that went backwards as unavailable', async () => {
		const a = await usage.read({ cgroup: true }, { root: v2, now: () => '2026-01-01T00:00:00Z' });
		const b = Object.freeze({
			...a,
			at: '2026-01-01T00:00:01.5Z',
			cpu: { ...a.cpu, userNs: 2_500_000_000n, systemNs: 1n },
			memory: { ...a.memory, peakBytes: 1n, currentBytes: 7n },
		});
		const used = usage.delta(a, b);
		expect(used.wallNs).toBe(1_500_000_000n);
		expect(used.cpu.userNs).toBe(500_000_000n);
		expect(used.cpu.systemNs).toBe('unavailable');
		expect(used.memory).toMatchObject({ peakBytes: 104_857_600n, currentBytes: 7n });
		expect(used.io.readBytes).toBe(0n);
		expect(() => usage.delta(a, { ...b, scope: 'process' })).toThrow(TypeError);
	});

	it('round-trips a reading through JSON and keeps unknown fields readable', async () => {
		const reading = await usage.read({ cgroup: true }, { root: v2 });
		const json = JSON.parse(JSON.stringify(usage.encode(reading)));
		expect(usage.decode(json)).toEqual(reading);
		expect(usage.decode({ ...json, gpu: { busyNs: '5' } }).cpu.userNs).toBe(reading.cpu.userNs);
		expect(() => usage.decode({ ...json, cpu: { ...json.cpu, userNs: 1.5 } })).toThrow();
	});

	it('stops sampling when the context ends and keeps the largest memory seen', async () => {
		await using owner = context.create({ id: 'usage-sample' });
		const seen: bigint[] = [];
		for await (const reading of usage.sample(owner, { cgroup: true }, { root: v2, intervalMs: 1 })) {
			seen.push(reading.memory.peakBytes as bigint);
			if (seen.length === 3) context.cancel(owner);
		}
		expect(seen).toEqual([104_857_600n, 104_857_600n, 104_857_600n]);
	});

	it('retains failed work and its measured interval without changing the thrown value', async () => {
		await using owner = context.create({ id: 'failure' });
		const error = new Error('stopped');
		const fail = async () => {
			throw error;
		};
		const target = { cgroup: true } as const;
		const times = ['2026-01-01T00:00:00Z', '2026-01-01T00:00:03Z'];
		const result = await usage.settle(owner, target, fail, { root: v2, now: () => times.shift()! });
		if (result.ok || !('usage' in result)) throw new Error('Expected a measured failure.');
		expect(result.error).toBe(error);
		expect(result.usage.to).toBe('2026-01-01T00:00:03Z');
		expect(result.usage.scope).toBe('cgroup');
		await expect(usage.measure(owner, target, fail, { root: v2 })).rejects.toBe(error);
	});

	it('reports a clock failure separately from the original rejection', async () => {
		await using owner = context.create({ id: 'clock' });
		const error = new Error('job failed');
		const clock = new Error('clock failed');
		let started = false;
		const result = await usage.settle(owner, { pid: 'self' }, async () => {
			started = true;
			throw error;
		}, {
			root: v2,
			now() {
				if (started) throw clock;
				return '2026-01-01T00:00:00Z';
			},
		});
		if (result.ok || !('readingError' in result)) throw new Error('Expected two independent failures.');
		expect(result.error).toBe(error);
		expect(result.readingError).toBe(clock);
	});

	it('measures the memory a live call allocates', { skip: !linux }, async () => {
		await using owner = context.create({ id: 'usage-measure' });
		const size = 64 * 1024 * 1024;
		const { value, usage: used } = await usage.measure(owner, { pid: 'self' }, async () => {
			const block = new Uint8Array(size);
			block.fill(1);
			return block;
		});
		expect(value.byteLength).toBe(size);
		// A host that exposes the path but denies the read gives unavailable, never a false number.
		if (used.memory.peakBytes === 'unavailable') return;
		expect(Number(used.memory.peakBytes)).toBeGreaterThan(size * 0.9);
		expect(used.wallNs > 0n).toBe(true);
	});
});
