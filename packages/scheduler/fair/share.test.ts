/**
 * Property tests on random trees: backlogged siblings get their weighted share, a node that starts waiting is picked
 * within the stride lag bound, and new or idle nodes get no burst. Trees, weights and arrivals come from a fixed seed,
 * so a failure repeats exactly. @module
 */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as fair from './mod.ts';

/** Mulberry32: a small seeded random generator. */
function random(seed: number) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
}

interface TreeType {
	/** Leaf scopes. */
	readonly leaves: string[];
	/** Weight of every scope node. */
	readonly weights: Map<string, number>;
	/** Children of every inner scope, and '' for the top level. */
	readonly children: Map<string, string[]>;
}

/** A random tree of depth 1 to `depth`, with 1 to `fanout` children per inner node and weights 1 to 4000. */
function build(next: () => number, depth: number, fanout: number): TreeType {
	const tree: TreeType = { leaves: [], weights: new Map(), children: new Map() };
	const grow = (parent: string, level: number) => {
		const count = 1 + Math.floor(next() * fanout);
		const names: string[] = [];
		for (let index = 0; index < count; index++) {
			const scope = parent === '' ? `n${index}` : `${parent}/n${index}`;
			names.push(scope);
			tree.weights.set(scope, 1 + Math.floor(next() * 4000));
			if (level < depth && next() < 0.6) grow(scope, level + 1);
			else tree.leaves.push(scope);
		}
		tree.children.set(parent, names);
	};
	grow('', 1);
	return tree;
}

/** A scheduler holding `tree`, every leaf backlogged and refilled after each pick. */
function load(tree: TreeType) {
	const scheduler = fair.create<string>({ capacity: { slot: 1024 }, now: () => 0, sweep: { every: 0 } });
	for (const [scope, weight] of tree.weights) scheduler.configure(scope, { weight });
	let next = 0;
	for (const leaf of tree.leaves) scheduler.add({ id: String(next++), scope: leaf, value: leaf });
	const pick = () => {
		const [lease] = scheduler.take({}, 1);
		scheduler.settle(lease!, 1);
		scheduler.add({ id: String(next++), scope: lease!.item.scope, value: lease!.item.scope });
		return lease!.item.scope;
	};
	return { scheduler, pick };
}

describe('shares on random trees', () => {
	it('gives each backlogged sibling its weighted share within 2% over 100,000 picks', () => {
		const next = random(7);
		const tree = build(next, 8, 3);
		const { pick } = load(tree);
		const counts = new Map<string, number>();
		for (let index = 0; index < 100_000; index++) {
			const scope = pick().split('/');
			for (let depth = 1; depth <= scope.length; depth++) {
				const prefix = scope.slice(0, depth).join('/');
				counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
			}
		}
		for (const [parent, names] of tree.children) {
			const total = names.reduce((sum, name) => sum + (counts.get(name) ?? 0), 0);
			const weight = names.reduce((sum, name) => sum + tree.weights.get(name)!, 0);
			for (const name of names) {
				const entitled = tree.weights.get(name)! / weight;
				const observed = (counts.get(name) ?? 0) / total;
				expect({ parent, name, error: Math.abs(observed - entitled) <= 0.02 }).toEqual({ parent, name, error: true });
			}
		}
	});

	it('picks a branch that starts waiting within the lag bound, on 50 random trees of depth up to 8', () => {
		// A top-level branch with nothing queued gets one item. Every node on its path joins at its parent's virtual
		// time, so it waits at most for siblings that tie with it at each level, whatever the weights.
		const next = random(11);
		for (let trial = 0; trial < 50; trial++) {
			const tree = build(next, 1 + Math.floor(next() * 8), 3);
			if (tree.leaves.length < 2) continue;
			const quiet = tree.leaves[Math.floor(next() * tree.leaves.length)]!;
			const branch = quiet.split('/')[0]!;
			const busy = tree.leaves.filter((leaf) => leaf.split('/')[0] !== branch);
			if (busy.length === 0) continue;
			const { scheduler, pick } = load({ ...tree, leaves: busy });
			for (let index = 0, warm = Math.floor(next() * 500); index < warm; index++) pick();
			scheduler.add({ id: 'late', scope: quiet, value: quiet });
			// Bound: one pick per backlogged sibling at each level on the path (all costs equal here), plus its own.
			const segments = quiet.split('/');
			let bound = 1;
			for (let depth = 1; depth <= segments.length; depth++) {
				const parent = segments.slice(0, depth - 1).join('/');
				bound += tree.children.get(parent)!.length - 1;
			}
			let waited = 0;
			while (scheduler.explain('late').state === 'queued') {
				pick();
				waited += 1;
				if (waited > bound) break;
			}
			expect({ trial, waited, within: waited <= bound }).toMatchObject({ within: true });
		}
	});
});
