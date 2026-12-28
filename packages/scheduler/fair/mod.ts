/**
 * An in-memory hierarchical fair scheduler. Work is grouped by a `/` scope such as `acme/sales/emea`. Every prefix of a
 * scope is a tenant, and each tenant gets a share of the work in proportion to its weight among its siblings that have
 * work waiting. One tenant that queues 10,000 items does not make another tenant's one item wait behind them.
 *
 * ```ts
 * import * as fair from '@okikio/scheduler/fair';
 * const scheduler = fair.create<string>({ capacity: { slot: 4 } });
 * for (let i = 0; i < 100; i++) scheduler.add({ id: `a${i}`, scope: 'acme', value: 'bulk' });
 * scheduler.add({ id: 'z0', scope: 'zed', value: 'one' });
 * const leases = scheduler.take({}, 2); // one from acme, one from zed
 * for (const lease of leases) scheduler.settle(lease, 100);
 * ```
 *
 * It is also the reference for the PostgreSQL store's claim order: both compute the same picks on the same input.
 * See the package README for the model, the bounds and the limits.
 * @module
 */
import * as cost from './cost.ts';
import { explain, nextReady, snapshot } from './explain.ts';
import * as gcra from './gcra.ts';
import { parseScope } from './scope.ts';
import * as tree from './tree.ts';
import type {
	BandType,
	ConstraintPolicyType,
	FairOptionsType,
	FairType,
	LeaseType,
	NodePolicyType,
	PathType,
} from './types.ts';

export * from './scope.ts';
/** Pass arithmetic and the path hash, shared with stores that keep the same tree in a database. */
export { hash, Self, step, Stride, Weight } from './tree.ts';
export { average, correct, cost, DefaultDemand, Scale } from './cost.ts';
export type * from './types.ts';

/** Thrown by `add()` for an item that cannot be queued: a duplicate ID, a bad band, demand or constraint list. */
export class FairItemError extends TypeError {
	/** Always `FairItemError`. */
	override readonly name = 'FairItemError';
}

/** Thrown by `configure()` and `configureConstraint()` for a policy outside its ranges. */
export class FairPolicyError extends RangeError {
	/** Always `FairPolicyError`. */
	override readonly name = 'FairPolicyError';
}

/** Thrown by `settle()` for a lease this scheduler did not give or already settled. */
export class FairLeaseError extends Error {
	/** Always `FairLeaseError`. */
	override readonly name = 'FairLeaseError';
}

/** Default weights of bands 1 to 5. */
export const BandWeights: readonly [number, number, number, number, number] = Object.freeze([
	64_000,
	16_000,
	4000,
	2000,
	1000,
]);

/** The band an item gets when it asks for none, and the first band a scope may use when its policy sets none. */
export const DefaultBand: BandType = 3;

/** Create a scheduler. `capacity` names every dimension an item's demand may use. */
export function create<Value>(options: FairOptionsType): FairType<Value> {
	const capacity = Object.freeze({ ...options.capacity });
	for (const [dimension, total] of Object.entries(capacity)) {
		if (!(total > 0) || !Number.isFinite(total)) throw new FairPolicyError(`Capacity ${dimension} must be above 0.`);
	}
	const clock = options.now ?? (() => performance.now());
	const strict = options.bands === 'strict';
	const weights = Array.isArray(options.bands) ? options.bands : BandWeights;
	const promoteAfterMs = options.promoteAfterMs ?? 30_000;
	const every = options.sweep?.every ?? 16;
	const ageLimitMs = options.sweep?.ageLimitMs ?? 60_000;
	const root = tree.node<Value>(undefined, '');
	const bands = new Map<BandType, tree.NodeType<Value>>();
	for (const band of [1, 2, 3, 4, 5] as const) {
		bands.set(band, tree.node(root, `band:${band}`, undefined, strict ? 1000 : weights[band - 1]));
	}
	const scopes = new Map<string, tree.SharedType>();
	const constraints = new Map<string, tree.ConstraintType>();
	const entries = new Map<string, tree.EntryType<Value>>();
	const leases = new Map<string, { lease: LeaseType<Value>; entry: tree.EntryType<Value> }>();
	const requested = new Map<string, BandType>();
	const expected = new Map<string, number>();
	const used: Record<string, number> = {};
	let seq = 0, picks = 0, promoted = -Infinity;

	/** The shared state of a scope and of every prefix above it. */
	const shared = (path: PathType): tree.SharedType => {
		let parent: tree.SharedType | undefined;
		for (let depth = 1; depth <= path.length; depth++) {
			const key = path.slice(0, depth).join('/');
			let current = scopes.get(key);
			if (current === undefined) {
				scopes.set(
					key,
					current = { key, path: path.slice(0, depth), parent, policy: undefined, active: 0, rate: { tat: -Infinity } },
				);
			}
			parent = current;
		}
		return parent!;
	};
	/** The `.` node that holds items of `path` in `band`, made on demand. */
	const leaf = (band: BandType, path: PathType): tree.NodeType<Value> => {
		let current = bands.get(band)!;
		for (let depth = 1; depth <= path.length; depth++) {
			const segment = path[depth - 1]!;
			current = current.children.get(segment) ?? tree.node(current, segment, shared(path.slice(0, depth)));
		}
		return current.children.get(tree.Self) ?? tree.node(current, tree.Self);
	};
	/** Prefixes of a scope, root first. */
	const prefixes = (path: PathType) => path.map((_, depth) => scopes.get(path.slice(0, depth + 1).join('/'))!);
	/** The most restrictive `topBand` on the path; 3 when none is set. */
	const topBand = (path: PathType): BandType => {
		let top: BandType | undefined;
		for (const scope of prefixes(path)) {
			const value = tree.field(scope, 'topBand');
			if (value !== undefined && (top === undefined || value > top)) top = value;
		}
		return top ?? DefaultBand;
	};
	/** Strict bands: move items that waited `promoteAfterMs` in their band up one band. */
	const promote = (now: number) => {
		if (!strict || now - promoted < promoteAfterMs / 4) return;
		promoted = now;
		for (const entry of entries.values()) {
			if (entry.band === 1 || now - entry.enqueuedAt < promoteAfterMs) continue;
			tree.dequeue(entry);
			entry.band = (entry.band - 1) as BandType;
			entry.leaf = leaf(entry.band, parseScope(entry.item.scope));
			entry.enqueuedAt = now;
			tree.enqueue(entry);
		}
	};
	/** The oldest item waiting longer than the age limit that this holder can run now. */
	const swept = (pick: tree.PickType<Value>): tree.EntryType<Value> | undefined => {
		for (const entry of entries.values()) {
			if (pick.now - entry.addedAt <= ageLimitMs) return undefined;
			if (pick.lanes !== undefined && !pick.lanes.has(entry.lane)) continue;
			if (!tree.reachable(entry.leaf, pick) || tree.short(entry.demand, pick.free) !== undefined) continue;
			if (tree.constrained(entry.item.constraints, constraints, pick.now) === undefined) return entry;
		}
		return undefined;
	};
	const view = () => ({ root, entries, leased: leases, constraints, capacity, used, strict, now: clock() });

	return {
		add(item) {
			const path = parseScope(item.scope);
			if (typeof item.id !== 'string' || entries.has(item.id) || leases.has(item.id)) {
				throw new FairItemError(`Item ${item.id} is already queued or leased.`);
			}
			const band = item.band ?? DefaultBand;
			if (![1, 2, 3, 4, 5].includes(band)) throw new FairItemError('A band is 1 to 5.');
			const demand = item.demand ?? cost.DefaultDemand;
			for (const [dimension, units] of Object.entries(demand)) {
				if (capacity[dimension] === undefined) throw new FairItemError(`Unknown demand dimension ${dimension}.`);
				if (!(units >= 0) || units > capacity[dimension]) {
					throw new FairItemError(`Demand ${dimension} must be from 0 to ${capacity[dimension]}.`);
				}
			}
			if ((item.constraints?.length ?? 0) > 4) throw new FairItemError('An item has at most 4 constraint keys.');
			shared(path);
			const lowered = Math.max(band, topBand(path)) as BandType;
			const now = clock();
			const entry: tree.EntryType<Value> = {
				item,
				band: lowered,
				seq: seq++,
				addedAt: now,
				enqueuedAt: now,
				lane: item.lane ?? '',
				demand,
				cost: cost.cost(demand, capacity),
				leaf: leaf(lowered, path),
				previous: undefined,
				next: undefined,
			};
			entries.set(item.id, entry);
			if (lowered !== band) requested.set(item.id, band);
			tree.enqueue(entry);
		},
		remove(id) {
			const entry = entries.get(id);
			if (entry === undefined) return false;
			tree.dequeue(entry);
			entries.delete(id);
			requested.delete(id);
			return true;
		},
		take(holder, limit) {
			const now = clock();
			promote(now);
			const free: Record<string, number> = holder.free === undefined
				? Object.fromEntries(Object.entries(capacity).map(([key, total]) => [key, total - (used[key] ?? 0)]))
				: { ...holder.free };
			const lanes = holder.lanes === undefined ? undefined : new Set(holder.lanes);
			const exhausted = new Set<tree.NodeType<Value>>();
			const taken: LeaseType<Value>[] = [];
			while (taken.length < limit) {
				const pick: tree.PickType<Value> = {
					lanes,
					free,
					now,
					strict,
					constraints,
					exhausted,
					blocked: new Map(),
					leased: leases.size,
				};
				const due = every > 0 && picks % every === every - 1;
				const sweep = due ? swept(pick) : undefined;
				const entry = sweep ?? tree.choose(root, pick);
				if (entry === undefined) break;
				picks += 1;
				tree.charge(entry, entry.cost);
				const path = parseScope(entry.item.scope);
				for (const scope of prefixes(path)) {
					scope.active += 1;
					const rate = tree.field(scope, 'rate');
					if (rate !== undefined) gcra.spend(scope.rate, rate, now);
				}
				for (const key of entry.item.constraints ?? []) {
					const state = constraints.get(key);
					if (state === undefined) continue;
					state.active += 1;
					if (state.policy?.rate !== undefined) gcra.spend(state.rate, state.policy.rate, now);
				}
				for (const [dimension, units] of Object.entries(entry.demand)) {
					free[dimension] = (free[dimension] ?? 0) - units;
					used[dimension] = (used[dimension] ?? 0) + units;
				}
				entries.delete(entry.item.id);
				requested.delete(entry.item.id);
				const lease = Object.freeze({
					item: entry.item,
					band: entry.band,
					path,
					charged: entry.cost,
					takenAt: now,
					swept: sweep !== undefined,
				});
				leases.set(entry.item.id, { lease, entry });
				taken.push(lease);
			}
			return Object.freeze(taken);
		},
		settle(lease, heldMs) {
			const held = leases.get(lease.item.id);
			if (held === undefined || held.lease !== lease) throw new FairLeaseError('This lease is not held here.');
			leases.delete(lease.item.id);
			const group = held.entry.lane;
			const delta = cost.correct(lease.charged, heldMs, expected.get(group) ?? heldMs);
			expected.set(group, cost.average(expected.get(group), heldMs));
			tree.release(held.entry.leaf, delta);
			for (const scope of prefixes(lease.path)) scope.active -= 1;
			for (const key of lease.item.constraints ?? []) {
				const state = constraints.get(key);
				if (state !== undefined) state.active = Math.max(0, state.active - 1);
			}
			for (const [dimension, units] of Object.entries(held.entry.demand)) used[dimension]! -= units;
		},
		configure(scope, policy) {
			const path = parseScope(scope);
			if (policy !== undefined) check(policy, false);
			const target = shared(path);
			if (policy?.floor !== undefined) {
				let sum = policy.floor;
				for (const other of scopes.values()) {
					if (other !== target && other.parent === target.parent && other.path.length === path.length) {
						sum += other.policy?.floor ?? 0;
					}
				}
				if (sum > 1000) throw new FairPolicyError('Floors of sibling scopes sum to more than 1000.');
			}
			target.policy = policy === undefined ? undefined : Object.freeze({ ...policy });
		},
		configureConstraint(key, policy) {
			if (typeof key !== 'string' || key.length === 0 || key.length > 256) {
				throw new FairPolicyError('A constraint key has 1 to 256 characters.');
			}
			if (policy !== undefined) check(policy, true);
			let state = constraints.get(key);
			if (state === undefined) constraints.set(key, state = { policy: undefined, active: 0, rate: { tat: -Infinity } });
			state.policy = policy === undefined ? undefined : Object.freeze({ ...policy });
		},
		snapshot: () => snapshot(view()),
		nextReady: () => nextReady(view()),
		explain: (id) => explain(view(), id, requested.get(id)),
	};
}

/** Throw `FairPolicyError` for a field outside its range. */
function check(policy: NodePolicyType | ConstraintPolicyType, constraint: boolean): void {
	const node = policy as NodePolicyType;
	const whole = (value: number | undefined, label: string, maximum = Number.MAX_SAFE_INTEGER, minimum = 0) => {
		if (value !== undefined && (!Number.isInteger(value) || value < minimum || value > maximum)) {
			throw new FairPolicyError(`${label} must be an integer from ${minimum} to ${maximum}.`);
		}
	};
	whole(policy.maxActive, 'maxActive');
	if (policy.rate !== undefined) {
		try {
			gcra.assertRate(policy.rate);
		} catch (error) {
			throw new FairPolicyError((error as Error).message);
		}
	}
	if (constraint) return;
	whole(node.weight, 'weight', 1_000_000, 1);
	whole(node.floor, 'floor', 1000);
	whole(node.ceiling, 'ceiling', 1000);
	whole(node.topBand, 'topBand', 5, 1);
	if (node.floor !== undefined && node.ceiling !== undefined && node.floor > node.ceiling) {
		throw new FairPolicyError('A floor cannot be above its ceiling.');
	}
	if (node.inherit !== undefined) check(node.inherit, false);
}
