/**
 * Read-only views of the fair scheduler: `snapshot()` and `explain()`. Internal; `mod.ts` exposes them.
 * @module
 */
import * as tree from './tree.ts';
import type { BandType, BlockType, ExplainType, FairNodeSnapshotType, FairSnapshotType, HolderType } from './types.ts';

/** What the views read from a scheduler. */
export interface ViewType<Value> {
	readonly root: tree.NodeType<Value>;
	readonly entries: ReadonlyMap<string, tree.EntryType<Value>>;
	readonly leased: ReadonlyMap<string, { readonly lease: { readonly band: BandType } }>;
	readonly constraints: ReadonlyMap<string, tree.ConstraintType>;
	readonly capacity: Readonly<Record<string, number>>;
	readonly used: Readonly<Record<string, number>>;
	readonly strict: boolean;
	readonly now: number;
}

/** The tree with counters and the share each node is entitled to among its backlogged siblings. */
export function snapshot<Value>(view: ViewType<Value>): FairSnapshotType {
	const visit = (target: tree.NodeType<Value>, siblings: number): FairNodeSnapshotType => {
		const children = [...target.children.values()];
		const backlogged = children.reduce((sum, child) => sum + (child.total > 0 ? tree.weight(child) : 0), 0);
		const hasShare = target.total > 0 && siblings > 0;
		return Object.freeze({
			path: target.path,
			weight: tree.weight(target),
			pass: target.pass,
			active: target.active,
			backlog: target.total,
			share: hasShare ? tree.weight(target) / siblings : 0,
			children: Object.freeze(children.map((child) => visit(child, backlogged))),
		});
	};
	return Object.freeze({ queued: view.entries.size, leased: view.leased.size, root: visit(view.root, 0) });
}

/**
 * Why one item is not taken now, checked from the root down. The first check that fails is the answer:
 *
 * 1. a limit on a node of its path: `paused`, `maxActive`, `rate`;
 * 2. a constraint key: `constraint`;
 * 3. units it needs that leases hold now: `capacity`;
 * 4. a sibling that goes first at some level: `share`, naming that sibling;
 * 5. older items in its own leaf: `queue`, with how many are ahead.
 */
export function explain<Value>(view: ViewType<Value>, id: string, requested?: BandType): ExplainType {
	const leased = view.leased.get(id);
	if (leased !== undefined) return Object.freeze({ state: 'leased', band: leased.lease.band });
	const entry = view.entries.get(id);
	if (entry === undefined) return Object.freeze({ state: 'unknown' });
	const lowered = requested !== undefined && requested < entry.band;
	const answer = (blocked: BlockType): ExplainType =>
		Object.freeze({
			state: 'queued',
			band: entry.band,
			...(lowered ? { lowered: { from: requested, to: entry.band } } : {}),
			waitedMs: view.now - entry.addedAt,
			blocked,
		});
	const path: tree.NodeType<Value>[] = [];
	for (let current: tree.NodeType<Value> | undefined = entry.leaf; current?.parent; current = current.parent) {
		path.unshift(current);
	}
	for (const node of path) {
		const held = node.shared === undefined ? undefined : tree.limit(node.shared, view.now);
		if (held !== undefined) return answer(held);
	}
	const held = tree.constrained(entry.item.constraints, view.constraints, view.now);
	if (held !== undefined) return answer(held);
	const free = Object.fromEntries(
		Object.entries(view.capacity).map(([dimension, total]) => [dimension, total - (view.used[dimension] ?? 0)]),
	);
	const dimension = tree.short(entry.demand, free);
	if (dimension !== undefined) return answer({ reason: 'capacity', dimension });
	const holder: HolderType = { lanes: [entry.lane] };
	const pick: tree.PickType<Value> = {
		lanes: new Set(holder.lanes),
		free,
		now: view.now,
		strict: view.strict,
		constraints: view.constraints,
		exhausted: new Set(),
		blocked: new Map(),
		leased: view.leased.size,
	};
	for (const node of path) {
		const first = tree.rank(node.parent!, pick)[0];
		if (first !== undefined && first !== node) return answer({ reason: 'share', path: first.path });
	}
	let ahead = 0;
	for (const other of tree.ordered(entry.leaf, pick.lanes, Infinity)) {
		if (other === entry) break;
		ahead += 1;
	}
	return answer({ reason: 'queue', ahead });
}

/**
 * Earliest clock time at which an item can start without a release or a policy change.
 * Every rate on a path must have room, so the last deadline wins for one item. Across items the
 * first deadline wins. A full resource, a pause or a concurrency limit needs an event instead.
 */
export function nextReady<Value>(view: ViewType<Value>): number | undefined {
	const free = Object.fromEntries(
		Object.entries(view.capacity).map(([name, total]) => [name, total - (view.used[name] ?? 0)]),
	);
	let earliest = Infinity;
	items: for (const entry of view.entries.values()) {
		if (tree.short(entry.demand, free) !== undefined) continue;
		let at = view.now;
		for (let node: tree.NodeType<Value> | undefined = entry.leaf; node; node = node.parent) {
			if (!node.shared) continue;
			const block = tree.limit(node.shared, view.now);
			if (!block) continue;
			if (block.reason !== 'rate') continue items;
			at = Math.max(at, block.until);
		}
		for (const key of entry.item.constraints ?? []) {
			const block = tree.constrained([key], view.constraints, view.now);
			if (!block) continue;
			if (block.reason !== 'constraint' || block.until === undefined) continue items;
			at = Math.max(at, block.until);
		}
		earliest = Math.min(earliest, at);
	}
	return Number.isFinite(earliest) ? earliest : undefined;
}
