/**
 * The tree and the pick. Internal to `scheduler/fair`; `mod.ts` owns the public API.
 *
 * ```text
 *                     root
 *          ┌───────────┼───────────┐
 *       band:1      band:3       band:5        weights 64:16:4:2:1, or strict order
 *                 ┌────┴────┐
 *               org:a      org:b               one node per path prefix, per band
 *             ┌───┴───┐
 *           team:x    .                        "." holds items queued at org:a itself
 *             │
 *             .                                queues: per lane, continue first, then start
 * ```
 *
 * Each node keeps a `pass`. A pick walks from the root and, at each level, enters the eligible child with the
 * smallest pass. Ties go to the child with the older head item, then to a stable hash of the path, so every caller
 * computes the same order and early names are not favoured. A child with nothing runnable is marked exhausted and the
 * walk tries the next one, so one dead-end subtree never stops the pick. Taking an item of cost `c` adds `Stride * c / weight`
 * to the pass of every node on its path. A node with twice the weight gains pass half as fast, so it is picked
 * twice as often while both have backlog.
 *
 * Each parent keeps `vtime`, the pass of the child it last entered. A child that was idle compares as
 * `max(pass, parent.vtime)`, so time spent idle does not turn into a burst of saved credit.
 *
 * Limits (floor, ceiling, rate, paused) belong to the tenant path, not to one band, so `shared` state is one object
 * per path prefix that every band's copy of the node points to.
 * @module
 */
import * as gcra from './gcra.ts';
import type { BandType, BlockType, ConstraintPolicyType, ItemType, NodePolicyType, PathType } from './types.ts';

/** Pass units added for a cost-1024 pick at weight 1000. Large enough that integer passes stay exact. */
export const Stride = 2 ** 20;

/** Default node weight: 1.0 in milli-units. */
export const Weight = 1000;

/** The segment of the node that holds items queued at its parent's own path. */
export const Self = '.';

/** Limits and counters of one tenant path, shared by its node in every band. */
export interface SharedType {
	readonly key: string;
	readonly path: PathType;
	readonly parent: SharedType | undefined;
	policy: NodePolicyType | undefined;
	/** Leases under this path, in every band. */
	active: number;
	readonly rate: gcra.GcraStateType;
}

/** One shared constraint key. */
export interface ConstraintType {
	policy: ConstraintPolicyType | undefined;
	active: number;
	readonly rate: gcra.GcraStateType;
}

/** One queued item and what the pick needs to know about it. */
export interface EntryType<Value> {
	readonly item: ItemType<Value>;
	band: BandType;
	/** Arrival order; older entries have smaller numbers. */
	readonly seq: number;
	readonly addedAt: number;
	/** When it entered its current band; promotion resets it. */
	enqueuedAt: number;
	readonly lane: string;
	readonly demand: Readonly<Record<string, number>>;
	readonly cost: number;
	leaf: NodeType<Value>;
	/** Neighbours in the one queue that holds this entry. */
	previous: EntryType<Value> | undefined;
	next: EntryType<Value> | undefined;
}

/**
 * A first-in, first-out list of entries with O(1) removal from anywhere. A Map would also keep arrival order, but
 * reading its first entry after many deletions skips every deleted slot, which made picks slow on busy leaves.
 */
export class Fifo<Value> {
	first: EntryType<Value> | undefined;
	last: EntryType<Value> | undefined;
	/** Add at the end. */
	push(entry: EntryType<Value>): void {
		entry.previous = this.last;
		entry.next = undefined;
		if (this.last === undefined) this.first = entry;
		else this.last.next = entry;
		this.last = entry;
	}
	/** Remove an entry this list holds. */
	delete(entry: EntryType<Value>): void {
		if (entry.previous === undefined) this.first = entry.next;
		else entry.previous.next = entry.next;
		if (entry.next === undefined) this.last = entry.previous;
		else entry.next.previous = entry.previous;
		entry.previous = entry.next = undefined;
	}
	/** Entries, oldest first. */
	*values(): Generator<EntryType<Value>> {
		for (let current = this.first; current !== undefined; current = current.next) yield current;
	}
}

/** Items of one lane in one leaf, continue first. */
export interface LaneQueueType<Value> {
	readonly continue: Fifo<Value>;
	readonly start: Fifo<Value>;
}

/** One node of the tree. */
export interface NodeType<Value> {
	readonly segment: string;
	/** Full path from the root: band first. */
	readonly path: PathType;
	readonly parent: NodeType<Value> | undefined;
	readonly children: Map<string, NodeType<Value>>;
	/** Tenant limits; undefined for the root, band nodes and `.` nodes. */
	readonly shared: SharedType | undefined;
	/** Fixed weight of a band node. */
	readonly bandWeight: number | undefined;
	pass: number;
	vtime: number;
	/** Leases under this node, in this band. */
	active: number;
	/** Queued items under this node, per lane. */
	readonly backlog: Map<string, number>;
	/** Queued items under this node, all lanes. */
	total: number;
	/** Present only on `.` nodes. */
	readonly queues: Map<string, LaneQueueType<Value>> | undefined;
	/** `hash(path)`, the last tie-break. */
	readonly hash: number;
	/** Arrival number of the oldest item queued under this node, in any lane; Infinity when empty. */
	oldest: number;
}

/** Create a node. */
export function node<Value>(
	parent: NodeType<Value> | undefined,
	segment: string,
	shared?: SharedType,
	bandWeight?: number,
): NodeType<Value> {
	const path = parent === undefined ? [] : [...parent.path, segment];
	const created: NodeType<Value> = {
		segment,
		path,
		hash: hash(path),
		oldest: Infinity,
		parent,
		children: new Map(),
		shared,
		bandWeight,
		pass: 0,
		vtime: 0,
		active: 0,
		backlog: new Map(),
		total: 0,
		queues: segment === Self ? new Map() : undefined,
	};
	parent?.children.set(segment, created);
	return created;
}

/** The value of one policy field: the node's own, else the nearest ancestor's `inherit`. */
export function field<Key extends keyof Omit<NodePolicyType, 'inherit'>>(
	shared: SharedType,
	key: Key,
): NodePolicyType[Key] | undefined {
	if (shared.policy?.[key] !== undefined) return shared.policy[key];
	for (let current = shared.parent; current !== undefined; current = current.parent) {
		const inherited = current.policy?.inherit?.[key];
		if (inherited !== undefined) return inherited;
	}
	return undefined;
}

/** The weight a node competes with among its siblings. */
export function weight<Value>(target: NodeType<Value>): number {
	if (target.bandWeight !== undefined) return target.bandWeight;
	if (target.shared === undefined) return Weight;
	return field(target.shared, 'weight') ?? Weight;
}

/**
 * The pass added for `cost` units at `weight`: `Stride * cost / weight`, rounded away from 0 to a whole number. Passes
 * stay integers, so a store that keeps them in a `bigint` column computes the same values as this scheduler.
 */
export function step(cost: number, weight: number): number {
	return Math.sign(cost) * Math.ceil(Math.abs(cost) * Stride / weight);
}

/** Pass compared at selection: an idle node does not keep credit from before it was idle. */
export function effective<Value>(target: NodeType<Value>): number {
	return Math.max(target.pass, target.parent?.vtime ?? 0);
}

/** What holds a tenant path back on its own: paused, at its ceiling, or not yet due under its rate. */
export function limit(shared: SharedType, now: number): BlockType | undefined {
	if (field(shared, 'paused') === true) return { reason: 'paused', path: shared.path };
	const maxActive = field(shared, 'maxActive');
	if (maxActive !== undefined && shared.active >= maxActive) return { reason: 'maxActive', path: shared.path };
	const rate = field(shared, 'rate');
	if (rate !== undefined) {
		const until = gcra.due(shared.rate, rate, now);
		if (until > now) return { reason: 'rate', path: shared.path, until };
	}
	return undefined;
}

/** What holds an item back through one of its constraint keys. */
export function constrained(
	keys: readonly string[] | undefined,
	constraints: ReadonlyMap<string, ConstraintType>,
	now: number,
): BlockType | undefined {
	for (const key of keys ?? []) {
		const state = constraints.get(key);
		const policy = state?.policy;
		if (state === undefined || policy === undefined) continue;
		if (policy.paused === true || (policy.maxActive !== undefined && state.active >= policy.maxActive)) {
			return { reason: 'constraint', key };
		}
		if (policy.rate !== undefined) {
			const until = gcra.due(state.rate, policy.rate, now);
			if (until > now) return { reason: 'constraint', key, until };
		}
	}
	return undefined;
}

/** The first dimension where the demand does not fit the free units. */
export function short(
	demand: Readonly<Record<string, number>>,
	free: Readonly<Record<string, number>>,
): string | undefined {
	for (const [dimension, units] of Object.entries(demand)) {
		if ((free[dimension] ?? 0) < units) return dimension;
	}
	return undefined;
}

/** Queued items under a node in the selected lanes. */
export function backlog<Value>(target: NodeType<Value>, lanes: ReadonlySet<string> | undefined): number {
	if (lanes === undefined) return target.total;
	let count = 0;
	for (const lane of lanes) count += target.backlog.get(lane) ?? 0;
	return count;
}

/** State of one take() call. */
export interface PickType<Value> {
	readonly lanes: ReadonlySet<string> | undefined;
	readonly free: Record<string, number>;
	readonly now: number;
	readonly strict: boolean;
	readonly constraints: ReadonlyMap<string, ConstraintType>;
	/** Nodes with nothing runnable for this holder in this call. */
	readonly exhausted: Set<NodeType<Value>>;
	/** The last reason a leaf could not run an item in this call, for explain(). */
	readonly blocked: Map<NodeType<Value>, BlockType>;
	/** Leases held in the whole scheduler: the base of shares for scopes directly under a band. */
	readonly leased: number;
}

/** Entries a leaf may run, oldest first, continue class before start. At most `bound` per class. */
export function* ordered<Value>(
	leaf: NodeType<Value>,
	lanes: ReadonlySet<string> | undefined,
	bound = 32,
): Generator<EntryType<Value>> {
	for (const work of ['continue', 'start'] as const) {
		const heads: EntryType<Value>[] = [];
		for (const [lane, queue] of leaf.queues!) {
			if (lanes !== undefined && !lanes.has(lane)) continue;
			let taken = 0;
			for (const entry of queue[work].values()) {
				heads.push(entry);
				if (++taken >= bound) break;
			}
		}
		heads.sort((a, b) => a.seq - b.seq);
		yield* heads.slice(0, bound);
	}
}

/** The first entry of a leaf that fits the holder and its constraints, recording why others did not. */
function entry<Value>(leaf: NodeType<Value>, pick: PickType<Value>): EntryType<Value> | undefined {
	for (const candidate of ordered(leaf, pick.lanes)) {
		const dimension = short(candidate.demand, pick.free);
		if (dimension !== undefined) {
			pick.blocked.set(leaf, { reason: 'capacity', dimension });
			continue;
		}
		const held = constrained(candidate.item.constraints, pick.constraints, pick.now);
		if (held !== undefined) {
			pick.blocked.set(leaf, held);
			continue;
		}
		return candidate;
	}
	return undefined;
}

/** Whether a child may be entered now, before looking at its items. */
function open<Value>(child: NodeType<Value>, pick: PickType<Value>): boolean {
	if (pick.exhausted.has(child) || backlog(child, pick.lanes) === 0) return false;
	return child.shared === undefined || limit(child.shared, pick.now) === undefined;
}

/** A 32-bit FNV-1a hash of a path: a tie-break that does not depend on name order. */
export function hash(path: PathType): number {
	let value = 0x811c9dc5;
	for (const char of path.join('\u0000')) {
		value ^= char.codePointAt(0)!;
		value = Math.imul(value, 0x01000193) >>> 0;
	}
	return value;
}

/** Recompute `oldest` of one node from its queues or its children. */
function refresh<Value>(target: NodeType<Value>): void {
	let oldest = Infinity;
	if (target.queues !== undefined) {
		for (const queue of target.queues.values()) {
			if (queue.continue.first !== undefined) oldest = Math.min(oldest, queue.continue.first.seq);
			if (queue.start.first !== undefined) oldest = Math.min(oldest, queue.start.first.seq);
		}
	} else {
		for (const child of target.children.values()) oldest = Math.min(oldest, child.oldest);
	}
	target.oldest = oldest;
}

/** After `entry` left its queue, fix `oldest` on the nodes whose oldest it was. */
function forget<Value>(entry: EntryType<Value>): void {
	for (let current: NodeType<Value> | undefined = entry.leaf; current !== undefined; current = current.parent) {
		if (current.oldest !== entry.seq) break;
		refresh(current);
	}
}

/** A node's share of its parent's leases, in milli-units. */
export function share<Value>(target: NodeType<Value>, leased: number): number {
	if (target.shared === undefined) return 0;
	const base = target.shared.parent?.active ?? leased;
	return base === 0 ? 0 : target.shared.active * 1000 / base;
}

/**
 * Children in the order a pick tries them:
 *
 * 1. only open children (backlog in the holder's lanes, not paused, under `maxActive`, rate due);
 * 2. children at their `ceiling` share are dropped while a sibling below its own ceiling is open;
 * 3. children below their `floor` share first;
 * 4. with strict bands, the lowest band first;
 * 5. then the smallest pass, the older head item (in any lane), and the path hash.
 */
function candidates<Value>(parent: NodeType<Value>, pick: PickType<Value>) {
	const bound = (child: NodeType<Value>, key: 'floor' | 'ceiling') =>
		child.shared === undefined ? undefined : field(child.shared, key);
	const atCeiling = (child: NodeType<Value>) => {
		const ceiling = bound(child, 'ceiling');
		return ceiling !== undefined && share(child, pick.leased) >= ceiling;
	};
	const below = (child: NodeType<Value>) => {
		const floor = bound(child, 'floor');
		if (floor === undefined) return 1;
		return share(child, pick.leased) < floor ? 0 : 1;
	};
	let children = [...parent.children.values()].filter((child) => open(child, pick));
	if (children.some((child) => !atCeiling(child))) children = children.filter((child) => !atCeiling(child));
	const orderBySegment = pick.strict && parent.parent === undefined;
	const compare = (a: NodeType<Value>, b: NodeType<Value>) =>
		below(a) - below(b) ||
		(orderBySegment ? a.segment.localeCompare(b.segment) : 0) ||
		effective(a) - effective(b) ||
		a.oldest - b.oldest ||
		a.hash - b.hash;
	return { children, compare };
}

/** Children in pick order, sorted. Used by explain(); the pick itself takes the minimum lazily. */
export function rank<Value>(parent: NodeType<Value>, pick: PickType<Value>): NodeType<Value>[] {
	const { children, compare } = candidates(parent, pick);
	return children.sort(compare);
}

/** Walk down from `from`, backtracking past subtrees with nothing runnable. */
export function choose<Value>(from: NodeType<Value>, pick: PickType<Value>): EntryType<Value> | undefined {
	if (from.queues !== undefined) return entry(from, pick);
	const { children, compare } = candidates(from, pick);
	// Take the minimum, not a full sort: the first child usually has work, so one linear pass is the common cost.
	while (children.length > 0) {
		let best = 0;
		for (let index = 1; index < children.length; index++) {
			if (compare(children[index]!, children[best]!) < 0) best = index;
		}
		const child = children[best]!;
		const found = choose(child, pick);
		if (found !== undefined) return found;
		pick.exhausted.add(child);
		children.splice(best, 1);
	}
	return undefined;
}

/** Whether every node above `leaf` lets it run now. */
export function reachable<Value>(leaf: NodeType<Value>, pick: PickType<Value>): boolean {
	for (let current: NodeType<Value> | undefined = leaf; current !== undefined; current = current.parent) {
		if (current.shared !== undefined && limit(current.shared, pick.now) !== undefined) return false;
	}
	return true;
}

/** Charge a taken entry along its path and count it as active. */
export function charge<Value>(taken: EntryType<Value>, cost: number): void {
	const queue = taken.leaf.queues!.get(taken.lane)!;
	queue[taken.item.class ?? 'start'].delete(taken);
	forget(taken);
	for (let current: NodeType<Value> | undefined = taken.leaf; current !== undefined; current = current.parent) {
		current.total -= 1;
		current.backlog.set(taken.lane, (current.backlog.get(taken.lane) ?? 0) - 1);
		current.active += 1;
		const parent = current.parent;
		if (parent === undefined) continue;
		const before = effective(current);
		parent.vtime = before;
		current.pass = before + step(cost, weight(current));
	}
}

/** Apply a settle correction of `delta` cost units and release the entry's active count. */
export function release<Value>(leaf: NodeType<Value>, delta: number): void {
	for (let current: NodeType<Value> | undefined = leaf; current !== undefined; current = current.parent) {
		current.active -= 1;
		if (current.parent !== undefined && delta !== 0) current.pass += step(delta, weight(current));
	}
}

/** Queue an entry in its leaf and count it on every ancestor. */
export function enqueue<Value>(entry: EntryType<Value>): void {
	let queue = entry.leaf.queues!.get(entry.lane);
	if (queue === undefined) entry.leaf.queues!.set(entry.lane, queue = { continue: new Fifo(), start: new Fifo() });
	queue[entry.item.class ?? 'start'].push(entry);
	for (let current: NodeType<Value> | undefined = entry.leaf; current !== undefined; current = current.parent) {
		current.oldest = Math.min(current.oldest, entry.seq);
		current.total += 1;
		current.backlog.set(entry.lane, (current.backlog.get(entry.lane) ?? 0) + 1);
	}
}

/** Remove a queued entry and its counts. */
export function dequeue<Value>(entry: EntryType<Value>): void {
	entry.leaf.queues!.get(entry.lane)![entry.item.class ?? 'start'].delete(entry);
	forget(entry);
	for (let current: NodeType<Value> | undefined = entry.leaf; current !== undefined; current = current.parent) {
		current.total -= 1;
		current.backlog.set(entry.lane, (current.backlog.get(entry.lane) ?? 0) - 1);
	}
}
