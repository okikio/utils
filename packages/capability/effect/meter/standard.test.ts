import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as context from '@okikio/context';
import * as effects from '@okikio/capability/effect';
import * as usage from '@okikio/runtime/usage';
import * as meter from './mod.ts';
import * as standard from './standard.ts';

/** One process reading with every counter except throttled time. */
const before: usage.UsageType = {
	at: '2026-01-01T00:00:00Z',
	scope: 'process',
	cpu: { userNs: 310_000_000n, systemNs: 10_000_000n, throttledNs: 'unavailable' },
	memory: { rssBytes: 1024n, peakBytes: 2048n, currentBytes: 1024n },
	io: { readBytes: 0n, writeBytes: 0n },
	net: { scope: 'namespace', rxBytes: 0n, txBytes: 0n },
};

describe('standard usage meters', () => {
	it('names every standard meter once, with an exact integer value', () => {
		const declared = meter.compose(standard.Usage);
		expect(declared.map((entry) => entry.id)).toEqual([
			'usage.cpu.user',
			'usage.cpu.system',
			'usage.cpu.throttled',
			'usage.memory.peak',
			'usage.io.read',
			'usage.io.write',
			'usage.net.rx',
			'usage.net.tx',
			'usage.wall',
			'usage.queue.wait',
		]);
		expect(declared.every((entry) => entry.value === 'integer')).toBe(true);
		expect(standard.QueueWait.aggregation).toBe('histogram');
		expect(meter.groupAttributes(standard.QueueWait, { 'scope.1': 'acme', 'scope.2': 'sales', run: 'r1' }))
			.toEqual({ 'scope.1': 'acme', 'scope.2': 'sales' });
	});

	it('records each available counter of a delta and skips unavailable ones', async () => {
		const after = { ...before, at: '2026-01-01T00:00:02Z', cpu: { ...before.cpu, userNs: 2n ** 60n } };
		const delta = usage.delta(before, after);
		await using owner = context.create({ id: 'standard-usage' });
		const accepted: string[] = [];
		const ctx = effects.scope(owner, {
			effects: meter.compose(standard.Usage).map((entry) => meter.effect(entry)),
			emitter: {
				async emit(_ctx, occurrence) {
					accepted.push(occurrence.key);
				},
			},
		});
		const recorded = await standard.usage(ctx, delta, { key: 'job-1', attributes: { kind: 'resize' } });
		expect(accepted).toContain('job-1:usage.cpu.user');
		expect(accepted).not.toContain('job-1:usage.cpu.throttled');
		const cpu = recorded.find((occurrence) => occurrence.key === 'job-1:usage.cpu.user')!;
		expect(cpu.value).toMatchObject({ measurement: { from: before.at, to: after.at, scope: 'process' } });
		expect(standard.NetRx.networkScope).toBe('namespace');
		const [group] = await standard.usage(ctx, { ...delta, scope: 'cgroup' }, {
			key: 'job-2',
			meters: [standard.CpuUser],
		});
		expect(group!.value).toMatchObject({ measurement: { scope: 'cgroup' } });
		expect(meter.value(standard.CpuUser, cpu.value as meter.MeterValueReadingType)).toBe(2n ** 60n - 310_000_000n);
		const wall = recorded.find((occurrence) => occurrence.key === 'job-1:usage.wall')!;
		expect(meter.value(standard.Wall, wall.value as meter.MeterValueReadingType)).toBe(2_000_000_000n);
		await expect(standard.usage(ctx, delta, { key: 'job-1', meters: [standard.QueueWait] })).rejects.toThrow(
			TypeError,
		);
	});

	it('reports the accepted counters and preserves a later delivery failure', async () => {
		const delta = usage.delta(before, { ...before, at: '2026-01-01T00:00:02Z' });
		await using owner = context.create({ id: 'partial-usage' });
		const error = new Error('recipient stopped');
		const ctx = effects.scope(owner, {
			effects: meter.compose(standard.Usage).map((entry) => meter.effect(entry)),
			emitter: {
				async emit(_ctx, occurrence) {
					if (occurrence.key.endsWith(':usage.cpu.system')) throw error;
				},
			},
		});
		const result = await standard.usageBatch(ctx, delta, { key: 'run' });
		expect(result.accepted.map((entry) => entry.key)).toEqual(['run:usage.cpu.user']);
		expect(result.status).toBe('partial');
		if (result.status === 'partial') {
			expect(result.error).toBe(error);
			expect(result.rejectedIndex).toBe(1);
		}
	});
});
