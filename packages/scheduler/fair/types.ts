/**
 * Types of the in-memory hierarchical fair scheduler. Import them without loading the scheduler itself.
 * @module
 */

/**
 * A scope split on `/`, root first, such as `['acme', 'sales', 'emea']` for `acme/sales/emea`. A tenant is any prefix,
 * so an organization, a department and a team are each a tenant. `parseScope()` makes one and checks the rules.
 */
export type PathType = readonly string[];

/** A priority band: 1 goes first, 5 goes last. Every band keeps a share unless bands are `strict`. */
export type BandType = 1 | 2 | 3 | 4 | 5;

/** A GCRA rate: `perSecond` starts on average, with at most `burst` at once after an idle period. */
export interface RateType {
	/** Average starts per second. Must be above 0. */
	readonly perSecond: number;
	/** Starts allowed at once after an idle period. At least 1. */
	readonly burst: number;
}

/**
 * Weight and limits of one scope node. Every field is optional.
 *
 * - Limits stack: every limit on the path is checked, so a child limit above its parent's never takes effect.
 * - A field a node does not set comes from the nearest ancestor whose `inherit` sets it, so one policy on `acme` can
 *   limit each of its teams.
 */
export interface NodePolicyType {
	/** Share among backlogged siblings, in milli-units from 1 to 1,000,000: 1000 is 1.0, the default. */
	readonly weight?: number;
	/** Most leases this node and its descendants may hold at once. Default: no limit. */
	readonly maxActive?: number;
	/** Most starts per second for this node and its descendants. */
	readonly rate?: RateType;
	/**
	 * The first band this scope may use. Default 3, so bands 1 and 2 need a grant. An item asking for a higher priority
	 * runs at this band, and `explain()` reports it as lowered. The most restrictive value on the path wins.
	 */
	readonly topBand?: BandType;
	/** Hold every item under this node until set to `false` again. */
	readonly paused?: boolean;
	/**
	 * Share of the parent's leases, in milli-units, this node is picked first below. Siblings' floors sum to at most
	 * 1000. A node below its floor goes before siblings at or above theirs.
	 */
	readonly floor?: number;
	/**
	 * Share of the parent's leases, in milli-units, above which this node waits while a sibling below its own ceiling
	 * has work. When every sibling with work is at its ceiling, they share as usual. Nothing is preempted.
	 */
	readonly ceiling?: number;
	/** Defaults for every descendant that does not set the field itself. The nearest ancestor wins. */
	readonly inherit?: Omit<NodePolicyType, 'inherit'>;
}

/** Limits of one shared constraint key, such as `host:example.com`. Keys are not part of the tree. */
export type ConstraintPolicyType = Pick<NodePolicyType, 'maxActive' | 'rate' | 'paused'>;

/** Work of a run that already started (`continue`) goes before the first work of a new run (`start`). */
export type WorkClassType = 'start' | 'continue';

/** One unit of work offered to the scheduler. */
export interface ItemType<Value> {
	/** Unique among queued and leased items. */
	readonly id: string;
	/** The tenant scope, `/` separated, such as `acme/sales`. Items at `acme` and at `acme/sales` both run. */
	readonly scope: string;
	/** Requested priority band. Default 3. Lowered to the scope's `topBand` when that is lower in priority. */
	readonly band?: BandType;
	/** What kind of holder can run it, such as `chromium`. A holder that does not name lanes takes every lane. */
	readonly lane?: string;
	/** Default `start`. */
	readonly class?: WorkClassType;
	/** Units held while it runs, per capacity dimension. Default `{ slot: 1 }`. */
	readonly demand?: Readonly<Record<string, number>>;
	/** Shared limit keys, at most 4, such as `host:example.com`. */
	readonly constraints?: readonly string[];
	/** Your data. The scheduler does not read it. */
	readonly value: Value;
}

/** Options of `create()`. */
export interface FairOptionsType {
	/**
	 * `weighted` (default) gives bands 1 to 5 the weights 64:16:4:2:1, so band 5 still runs. Pass five weights to
	 * choose others. `strict` always takes the lowest band first and promotes an item one band after
	 * `promoteAfterMs` of waiting.
	 */
	readonly bands?: 'weighted' | 'strict' | readonly [number, number, number, number, number];
	/** Wait before a strict-band item moves up one band. Default 30,000 ms. */
	readonly promoteAfterMs?: number;
	/** Total units per dimension, such as `{ slot: 64, memory: 8192 }`. Costs are shares of these. */
	readonly capacity: Readonly<Record<string, number>>;
	/**
	 * The age sweep: every `every`-th pick (default 16) takes the oldest runnable item instead of the fair choice, if
	 * that item has waited more than `ageLimitMs` (default 60,000). It is still charged. `every: 0` turns it off.
	 */
	readonly sweep?: { readonly every?: number; readonly ageLimitMs?: number };
	/** Current time in milliseconds. Default `performance.now`. */
	readonly now?: () => number;
}

/** What a holder can run now. */
export interface HolderType {
	/** Lanes this holder serves. Omit to serve every lane. */
	readonly lanes?: readonly string[];
	/** Free units per dimension. Omit to use the scheduler's whole capacity less what its leases hold. */
	readonly free?: Readonly<Record<string, number>>;
}

/** One taken item. Pass it to `settle()` when the work ends. */
export interface LeaseType<Value> {
	/** The item as added. */
	readonly item: ItemType<Value>;
	/** The band it ran in, after any lowering or promotion. */
	readonly band: BandType;
	/** The scope as a path. */
	readonly path: PathType;
	/** The cost charged to every node on its path. */
	readonly charged: number;
	/** When it was taken, by the scheduler's clock. */
	readonly takenAt: number;
	/** Whether the starvation sweep took it rather than the fair choice. */
	readonly swept: boolean;
}

/** Why an item, or a node, is not taken now. */
export type BlockType =
	| { readonly reason: 'paused' | 'maxActive' | 'ceiling'; readonly path: PathType }
	| { readonly reason: 'rate'; readonly path: PathType; readonly until: number }
	| { readonly reason: 'constraint'; readonly key: string; readonly until?: number }
	| { readonly reason: 'capacity'; readonly dimension: string }
	| { readonly reason: 'lane'; readonly lane: string }
	| { readonly reason: 'share'; readonly path: PathType }
	| { readonly reason: 'queue'; readonly ahead: number };

/** The answer of `explain()`. */
export type ExplainType =
	| { readonly state: 'unknown' }
	| { readonly state: 'leased'; readonly band: BandType }
	| {
		readonly state: 'queued';
		readonly band: BandType;
		/** The band it asked for, when the scope's `topBand` lowered it. */
		readonly lowered?: { readonly from: BandType; readonly to: BandType };
		readonly waitedMs: number;
		/** The first thing that holds it back, checked from the root down. */
		readonly blocked: BlockType;
	};

/**
 * One node in a snapshot. Band nodes are named `band:1` to `band:5`. Items queued at a scope that also has children
 * sit in its implicit child `.`, so they compete with the children instead of being skipped.
 */
export interface FairNodeSnapshotType {
	/** Full path from the root: band first, then scope segments. */
	readonly path: PathType;
	/** Weight among siblings, in milli-units. */
	readonly weight: number;
	/** Stride pass: smaller goes first among siblings. */
	readonly pass: number;
	/** Leases held by this node and its descendants, in this band. */
	readonly active: number;
	/** Queued items in this node and its descendants, in this band. */
	readonly backlog: number;
	/** `weight` divided by the weights of its backlogged siblings, or 0 with no backlog. */
	readonly share: number;
	/** Child nodes, in creation order. */
	readonly children: readonly FairNodeSnapshotType[];
}

/** The tree, with counters and shares. */
export interface FairSnapshotType {
	/** Items waiting. */
	readonly queued: number;
	/** Items taken and not yet settled. */
	readonly leased: number;
	/** The root; its children are the five bands. */
	readonly root: FairNodeSnapshotType;
}

/** An in-memory hierarchical fair scheduler. */
export interface FairType<Value> {
	/** Queue an item. Throws `ScopeError` for an invalid scope and `FairItemError` for other invalid input. */
	add(item: ItemType<Value>): void;
	/** Remove a queued item. Returns whether it was queued. */
	remove(id: string): boolean;
	/** Take up to `limit` items this holder can run now, in fair order. Each is leased until `settle()`. */
	take(holder: HolderType, limit: number): readonly LeaseType<Value>[];
	/** End a lease. `heldMs` corrects its charge toward the time it really held its units. */
	settle(lease: LeaseType<Value>, heldMs: number): void;
	/** Set or clear the policy of a scope node. Takes effect on the next take. Throws `FairPolicyError`. */
	configure(scope: string, policy: NodePolicyType | undefined): void;
	/** Set or clear the limits of a shared constraint key. */
	configureConstraint(key: string, policy: ConstraintPolicyType | undefined): void;
	/** The tree, with passes, shares and counters. */
	snapshot(): FairSnapshotType;
	/** Earliest start on the scheduler clock across all lanes, or undefined if a release or policy change is required. */
	nextReady(): number | undefined;
	/** Why this item is not taken now. */
	explain(id: string): ExplainType;
}
