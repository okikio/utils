/** One claim pass takes batches when the store can, and never more than local or remote room. @module */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { ExecutionError } from '../execution.ts';
import type { ActivationType, ExecutionStore, HostType, IdentityType, JobType } from '../execution.ts';
import { claim, type ClaimSourceType, MaximumBatch } from './claims.ts';

const provider = (id: string, room = Infinity) => ({
	definitions: [{ kind: 'activity', id, version: '1' } as IdentityType],
	room: () => room,
});
const host: HostType = { id: 'h', generation: 1 };
const job = (index: number) => ({ path: `job-${index}` }) as unknown as JobType;

function source(store: Partial<ExecutionStore>, overrides: Partial<ClaimSourceType> = {}) {
	const started: string[] = [];
	const value: ClaimSourceType = {
		store: { activate: async () => undefined, ...store } as ExecutionStore,
		host,
		capacity: { activations: 1, activities: 40, finalizers: 2 },
		workflows: [],
		providers: [provider('a')],
		next: { activity: 0, finalizer: 0 },
		active: () => 0,
		running: () => true,
		startActivation: () => {},
		startJob: (taken, slot) => started.push(`${slot}:${taken.path}`),
		...overrides,
	};
	return { value, started };
}

describe('claim pass', () => {
	it('rescans for another activation only if a slot remains after launch', async () => {
		for (const activations of [1, 2]) {
			let active = 0;
			const { value } = source({ activate: async () => ({} as ActivationType) }, {
				capacity: { activations, activities: 0, finalizers: 0 },
				active: () => active,
				startActivation() {
					active++;
				},
			});
			expect(await claim(value)).toEqual({ rescan: activations > 1, busy: false });
			expect(active).toBe(1);
		}
	});

	it('takes up to 16 activities in one batch, then finalizers up to their free slots', async () => {
		const limits: number[] = [];
		const { value, started } = source({
			take: async () => undefined,
			takeBatch: async (_host, _definitions, options) => {
				limits.push(options.limit);
				return Array.from({ length: options.limit }, (_, index) => job(index));
			},
		});
		expect(await claim(value)).toEqual({ rescan: true, busy: false });
		expect(started).toHaveLength(MaximumBatch + 2);
		expect(limits).toEqual([MaximumBatch, 2]);
		expect(started.filter((entry) => entry.startsWith('finalizer'))).toHaveLength(2);
	});

	it('caps a batch at the room a remote provider has left', async () => {
		const limits: number[] = [];
		const { value } = source({
			take: async () => undefined,
			takeBatch: async (_host, _definitions, options) => {
				limits.push(options.limit);
				return [];
			},
		}, { providers: [provider('a', 3)] });
		await claim(value);
		expect(limits).toEqual([3, 2]);
	});

	it('lets an idle engine, a full engine and local work share one worker without sharing a quota', async () => {
		const calls: [string, number][] = [];
		const { value, started } = source({
			take: async (_host, definitions) => {
				calls.push([definitions[0]!.id, 1]);
				return undefined;
			},
			takeBatch: async (_host, definitions, options) => {
				calls.push([definitions[0]!.id, options.limit]);
				return Array.from({ length: options.limit }, (_, index) => job(index));
			},
		}, {
			capacity: { activations: 0, activities: 6, finalizers: 0 },
			providers: [provider('full', 0), provider('idle', 1), provider('other', 2), provider('local')],
		});
		expect(await claim(value)).toEqual({ rescan: true, busy: false });
		expect(started).toHaveLength(6);
		expect(calls).toEqual([['idle', 1], ['other', 2], ['local', 4]]);
	});

	it('reports busy instead of queueing when other claims hold the free capacity of a shared node', async () => {
		const { value } = source({
			take: async () => undefined,
			takeBatch: async (_host, _definitions, options) => {
				expect(options.wait).toBe(false);
				throw new ExecutionError('capacity_busy');
			},
		});
		expect(await claim(value)).toEqual({ rescan: false, busy: true });
		const failing = source({
			take: async () => undefined,
			takeBatch: async () => {
				throw new ExecutionError('stale_claim');
			},
		});
		await expect(claim(failing.value)).rejects.toThrow('stale_claim');
	});

	it('falls back to one take() per pass without takeBatch, and takes nothing while draining', async () => {
		let takes = 0;
		const { value, started } = source({
			take: async () => {
				takes++;
				return job(takes);
			},
		});
		expect(await claim(value)).toEqual({ rescan: true, busy: false });
		expect(started).toHaveLength(2);
		const draining = source({ take: async () => job(0) }, { running: () => false });
		expect(await claim(draining.value)).toEqual({ rescan: false, busy: false });
	});
});
