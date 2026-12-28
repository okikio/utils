import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as codecs from '@okikio/schema/codec';
import * as schemaCore from '@okikio/schema';
import * as workflow from '@okikio/workflow';
import { partition as publicPartition } from '@okikio/workflow';
import type { AdmissionType, ClientStore, ReferenceType } from '@okikio/workflow';
import * as partition from './partition.ts';

describe('partition options', () => {
	it('accepts scope paths and rejects values that break the path rules', () => {
		expect(partition.scope('acme')).toBe('acme');
		expect(partition.scope('acme/sales/emea')).toBe('acme/sales/emea');
		for (const bad of ['', 'a//b', '/a', 'a/', 'a/../b', ' a', 'a\u0000b', 'x'.repeat(65), 'a/b/c/d/e/f/g/h/i']) {
			expect(() => partition.scope(bad)).toThrow(partition.ScopeError);
		}
	});

	it('adds activity segments below the run scope and never past the limits', () => {
		expect(partition.below('acme/sales')).toBe('acme/sales');
		expect(partition.below('acme/sales', 'op/42')).toBe('acme/sales/op/42');
		expect(() => partition.below('a/b/c/d/e/f/g', 'h/i')).toThrow(partition.ScopeError);
		expect(() => partition.below('acme', '../other')).toThrow(partition.ScopeError);
	});

	it('defaults the band to 3 and accepts only bands 1 to 5', () => {
		expect(partition.priority(undefined)).toBe(3);
		for (const band of [1, 2, 3, 4, 5] as const) expect(partition.priority(band)).toBe(band);
		for (const bad of [0, 6, 2.5, '1', null]) expect(() => partition.priority(bad)).toThrow(RangeError);
	});

	it('normalizes a demand and rejects names, fractions and sizes outside the rules', () => {
		expect(partition.demand(undefined)).toEqual({ slot: 1 });
		expect(Object.keys(partition.demand({ tab: 1, slot: 1 }))).toEqual(['slot', 'tab']);
		expect(Object.isFrozen(partition.demand({ slot: 2 }))).toBe(true);
		expect(() => partition.demand({})).toThrow(RangeError);
		expect(() => partition.demand({ Slot: 1 })).toThrow(RangeError);
		expect(() => partition.demand({ slot: 0.5 })).toThrow(RangeError);
		expect(() => partition.demand({ slot: -1 })).toThrow(RangeError);
		expect(() => partition.demand([1])).toThrow(TypeError);
		const many = Object.fromEntries(Array.from({ length: 17 }, (_, index) => [`d${index}`, 1]));
		expect(() => partition.demand(many)).toThrow(RangeError);
	});

	it('sorts constraint keys and rejects duplicates, empty keys and more than four', () => {
		expect(partition.constraints(undefined)).toEqual([]);
		expect(partition.constraints(['proxy:b', 'host:a'])).toEqual(['host:a', 'proxy:b']);
		expect(() => partition.constraints(['a', 'a'])).toThrow(RangeError);
		expect(() => partition.constraints([''])).toThrow(RangeError);
		expect(() => partition.constraints(['a', 'b', 'c', 'd', 'e'])).toThrow(RangeError);
		expect(() => partition.constraints('a')).toThrow(TypeError);
	});
});

describe('submission with fair-scheduling options', () => {
	const Text = workflow.define({
		id: 'test.partition',
		version: '1',
		input: codecs.identity(schemaCore.string()),
		result: schemaCore.string(),
	});
	const policy = workflow.PolicySchema.parse({
		id: 'test.policy',
		version: '1',
		limits: {
			inputBytes: 1024,
			resultBytes: 1024,
			historyBytes: 4096,
			pendingRoots: 1,
			reservedSuccessors: 0,
			pendingChildren: 0,
			pendingFinalizers: 0,
		},
		claims: { leaseMs: 600, renewEveryMs: 100, recoverEveryMs: 25 },
		activities: [],
		workflows: [{ definition: Text, maxInstructions: 10, requires: [] }],
		successors: [],
		finalizers: [],
		retention: { dedupeMs: 1000, resultsMs: 1000, auditMs: 1000 },
	});
	/** A store that records what the client sends. */
	function recording() {
		const sent: AdmissionType[] = [];
		const ref: ReferenceType = {
			id: crypto.randomUUID(),
			namespace: 'test',
			scope: 'acme/sales',
			definition: { kind: 'workflow', id: Text.id, version: Text.version },
		};
		const store: ClientStore = {
			namespace: 'test',
			async accept(value) {
				sent.push(value);
				return ref;
			},
			async get() {
				return { ref, state: 'ready', epoch: 1 };
			},
			async cancel() {
				return 'too_late';
			},
			async repair() {},
		};
		return { sent, client: workflow.client({ store, policy }) };
	}

	it('sends the scope path, band, demand and keys it was given', async () => {
		const { sent, client } = recording();
		await client.submit(Text, 'x', {
			scope: 'acme/sales',
			key: 'k',
			priority: 2,
			demand: { tab: 1, slot: 1 },
			constraints: ['host:example.com'],
		});
		expect(sent[0]).toMatchObject({
			scope: 'acme/sales',
			key: 'k',
			priority: 2,
			demand: { slot: 1, tab: 1 },
			constraints: ['host:example.com'],
		});
		await client.submit(Text, 'y', { scope: 'acme', key: 'k2' });
		expect(Object.hasOwn(sent[1]!, 'priority')).toBe(false);
	});

	it('rejects an invalid scope or band before it reaches the store', async () => {
		const { sent, client } = recording();
		await expect(client.submit(Text, 'x', { scope: 'acme//sales', key: 'k' })).rejects.toThrow(
			publicPartition.ScopeError,
		);
		await expect(client.submit(Text, 'x', { scope: 'acme', key: 'k', priority: 9 as never })).rejects.toThrow(
			RangeError,
		);
		expect(sent).toEqual([]);
	});
});
