/**
 * The fair pick of one claim, in memory. A claim reads the leaves that have ready work and the stride state of the
 * nodes above them, then this module walks that small tree the same way the in-memory scheduler
 * (`@okikio/scheduler/fair`) does:
 *
 * ```text
 * root                       at each level: the open child with the smallest effective pass,
 * ├─ band:1   weight 64000   then the older head job, then a stable hash of the path
 * └─ band:3   weight 4000
 *    ├─ acme                 a child with nothing takeable is marked exhausted and the walk
 *    │  ├─ .   (acme's jobs) goes back up and tries the next one, so a dead end never stops the claim
 *    │  └─ sales/.
 *    └─ zed/.
 * ```
 *
 * Taking a job of cost `c` adds `step(c, weight)` to the pass of every node on its path. The claim then writes the
 * change of each touched node back with additions (`statements/claim.ts`), so two hosts that claimed under one node at
 * the same time both keep their charge.
 *
 * Bands always use the default weights. The store has no strict bands.
 *
 * @module
 */
import * as fair from '@okikio/scheduler/fair';
import { queue, self } from './statements/claim.ts';

/** One leaf with ready work, as `statements/claim.ts` `ready()` reads it. */
export interface ReadyType {
	readonly leaf: string;
	/** Oldest `available` of its ready jobs, in epoch milliseconds. */
	readonly head: number;
	readonly ready: number;
}

/** The stored stride state of one node. */
export interface StateType {
	readonly path: string;
	readonly pass: number;
	readonly vtime: number;
}

/** One node of the claim's tree. */
export interface NodeType {
	readonly path: string;
	readonly parent: NodeType | undefined;
	readonly children: NodeType[];
	readonly weight: number;
	/** Only paths tied on both pass and age need a hash. */
	hash?: number;
	/** The stride state read from the database; `pass` and `vtime` below start from it. */
	readonly read: { readonly pass: number; readonly vtime: number };
	pass: number;
	vtime: number;
	/** Oldest head of a ready job under this node, in epoch milliseconds. */
	head: number;
	/** Ready jobs under this node that this claim may still try. */
	ready: number;
	/** True on a queue node (`.`), which holds jobs. */
	readonly queue: boolean;
	/** The leaf whose jobs a queue node holds. */
	readonly leaf: string | undefined;
}

/** A node's pass changes and its new `vtime`, ready to write back. */
export interface ChangeType {
	readonly path: string;
	readonly pass: number;
	readonly vtime: number;
}

/** Every node path a claim needs for `leaves`, root first, and the scope paths whose weights it needs. */
export function paths(leaves: readonly string[]): { readonly nodes: string[]; readonly scopes: string[] } {
	const nodes = new Set<string>(['']);
	// The empty scope governs every band, even when all jobs belong to named scopes.
	const scopes = new Set<string>(['']);
	for (const leaf of leaves) {
		const scope = leaf.indexOf('/') + 1;
		for (let end = leaf.indexOf('/'); end !== -1; end = leaf.indexOf('/', end + 1)) {
			nodes.add(leaf.slice(0, end));
			if (end >= scope) scopes.add(leaf.slice(scope, end));
		}
		nodes.add(leaf);
		nodes.add(queue(leaf));
		if (scope > 0) scopes.add(leaf.slice(scope));
	}
	return { nodes: [...nodes], scopes: [...scopes] };
}

/** The weight of a node path: a band's fixed weight, a scope's stored weight, or 1000. */
function weigh(path: string, weights: ReadonlyMap<string, number>): number {
	const slash = path.indexOf('/');
	if (slash === -1) {
		const band = Number(path.slice('band:'.length));
		return fair.BandWeights[band - 1] ?? fair.Weight;
	}
	if (path.endsWith(`/${self}`)) return fair.Weight;
	return weights.get(path.slice(slash + 1)) ?? fair.Weight;
}

/** The tree of one claim. */
export class Tree {
	/** The namespace root. */
	readonly root: NodeType;
	/** Every node by path. */
	readonly nodes: Map<string, NodeType> = new Map();
	/** Nodes whose state this claim changed. */
	readonly #touched = new Set<NodeType>();

	/**
	 * Build the tree of `ready` leaves. `states` and `weights` may miss rows: a node with no row starts at pass 0, and a
	 * scope with no policy weighs 1000.
	 */
	constructor(ready: readonly ReadyType[], states: readonly StateType[], weights: ReadonlyMap<string, number>) {
		const stored = new Map(states.map((state) => [state.path, state]));
		const make = (path: string, parent: NodeType | undefined): NodeType => {
			const state = stored.get(path);
			const created: NodeType = {
				path,
				parent,
				children: [],
				weight: path === '' ? fair.Weight : weigh(path, weights),
				read: { pass: state?.pass ?? 0, vtime: state?.vtime ?? 0 },
				pass: state?.pass ?? 0,
				vtime: state?.vtime ?? 0,
				head: Infinity,
				ready: 0,
				queue: path.endsWith(`/${self}`),
				leaf: path.endsWith(`/${self}`) ? path.slice(0, -2) : undefined,
			};
			parent?.children.push(created);
			this.nodes.set(path, created);
			return created;
		};
		this.root = make('', undefined);
		for (const entry of ready) {
			const path = queue(entry.leaf);
			let current = this.root;
			for (let end = path.indexOf('/'); end !== -1; end = path.indexOf('/', end + 1)) {
				const prefix = path.slice(0, end);
				current = this.nodes.get(prefix) ?? make(prefix, current);
			}
			current = this.nodes.get(path) ?? make(path, current);
			for (let node: NodeType | undefined = current; node !== undefined; node = node.parent) {
				node.ready += entry.ready;
				node.head = Math.min(node.head, entry.head);
			}
		}
	}

	/**
	 * Set each inner node's `vtime` to the smallest pass among its children that have ready work. Use this when the
	 * stored state has no `vtime`, as for activations, so a child back from idle starts level with its busy siblings.
	 */
	level(node: NodeType = this.root): void {
		if (node.queue) return;
		// A scope may have more children than the runtime permits in one function call.
		let first = Infinity;
		for (const child of node.children) {
			if (child.ready > 0) first = Math.min(first, child.pass);
			this.level(child);
		}
		if (first !== Infinity) node.vtime = first;
	}

	/** The pass a node competes with: an idle node does not keep credit from before it was idle. */
	static effective(node: NodeType): number {
		return Math.max(node.pass, node.parent?.vtime ?? 0);
	}

	/** The queue node to take from next, or `undefined` when no leaf has ready work left. */
	choose(from: NodeType = this.root): NodeType | undefined {
		if (from.queue) return from.ready > 0 ? from : undefined;
		const children = from.children.filter((child) => child.ready > 0);
		while (children.length > 0) {
			let best = 0;
			for (let index = 1; index < children.length; index++) {
				if (compare(children[index]!, children[best]!) < 0) best = index;
			}
			const found = this.choose(children[best]!);
			if (found !== undefined) return found;
			children.splice(best, 1);
		}
		return undefined;
	}

	/** Remove a whole paused scope or an unavailable queue from this claim. */
	exhaust(node: NodeType): void {
		const count = node.ready;
		if (count === 0) return;
		// A policy can pause both a tenant and one of its teams. Clear every descendant
		// so a later pause or age sweep cannot subtract the same work a second time.
		clear(node);
		for (let parent = node.parent; parent !== undefined; parent = parent.parent) {
			parent.ready -= count;
			refresh(parent);
		}
	}

	/**
	 * Charge a job of `cost` taken from `node`, a queue node. `head` is the queue's next oldest job, or `Infinity` when
	 * this claim does not know one.
	 */
	charge(node: NodeType, cost: number, head = Infinity): void {
		node.head = head;
		for (let current: NodeType | undefined = node; current !== undefined; current = current.parent) {
			current.ready -= 1;
			if (current !== node) refresh(current);
			const parent = current.parent;
			if (parent === undefined) continue;
			const before = Tree.effective(current);
			parent.vtime = before;
			current.pass = before + fair.step(cost, current.weight);
			this.#touched.add(current).add(parent);
		}
	}

	/** The changes to write back, in path order. */
	changes(): ChangeType[] {
		return [...this.#touched]
			.filter((node) => node.pass !== node.read.pass || node.vtime > node.read.vtime)
			.sort((a, b) => {
				if (a.path < b.path) return -1;
				return a.path > b.path ? 1 : 0;
			})
			.map((node) => ({ path: node.path, pass: node.pass - node.read.pass, vtime: node.vtime }));
	}
}

/** Clear each available descendant once, even when pauses overlap. */
function clear(node: NodeType): void {
	node.ready = 0;
	node.head = Infinity;
	for (const child of node.children) if (child.ready > 0) clear(child);
}

/** Only eligible jobs contribute to a scope's age when sibling passes tie. */
function refresh(node: NodeType): void {
	let oldest = Infinity;
	for (const child of node.children) if (child.ready > 0) oldest = Math.min(oldest, child.head);
	node.head = oldest;
}

/** Reuse the scheduler's tie break for siblings with equal pass and head time. */
function hash(node: NodeType): number {
	return node.hash ??= fair.hash(node.path.split('/'));
}

/** Sibling order: effective pass, then the older head, then the path hash. */
function compare(a: NodeType, b: NodeType): number {
	return Tree.effective(a) - Tree.effective(b) || a.head - b.head || hash(a) - hash(b);
}

/** The nodes of a queue path from the queue up to the band, with each node's weight, for a settle correction. */
export function lineage(leaf: string, weights: ReadonlyMap<string, number>): { path: string; weight: number }[] {
	const segments = queue(leaf).split('/');
	const found: { path: string; weight: number }[] = [];
	for (let depth = segments.length; depth >= 1; depth--) {
		const path = segments.slice(0, depth).join('/');
		found.push({ path, weight: weigh(path, weights) });
	}
	return found;
}
