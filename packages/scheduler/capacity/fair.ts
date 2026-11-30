/**
 * Fair admission to a local capacity pool. `capacity.acquire()` serves waiters in arrival order, so one tenant that
 * asks for 1,000 leases makes every other tenant wait behind it. This pool serves waiters by `/` scope instead, with
 * the hierarchical fair scheduler of `@okikio/scheduler/fair`: each tenant prefix gets a share of the pool in
 * proportion to its weight among the tenants that are waiting.
 *
 * ```ts
 * import * as fair from '@okikio/scheduler/capacity/fair';
 * const pool = fair.create({ browsers: 2 });
 * fair.configure(pool, 'acme', { weight: 3000 }); // acme gets 3 of every 4 starts while both wait
 * const lease = await fair.acquire(pool, { scope: 'acme/sales', demand: { browsers: 1 } });
 * try {
 *   // use one browser
 * } finally {
 *   lease.release();
 * }
 * ```
 *
 * Use it in one process. Each lease holds its units until `release()`. A request is atomic: it gets every unit it
 * asks for, or it waits. A request larger than the pool, or for an unknown resource, fails before it waits.
 * @module
 */
import * as scheduler from '../fair/mod.ts';
import type {
	BandType,
	ConstraintPolicyType,
	ExplainType,
	FairSnapshotType,
	LeaseType,
	NodePolicyType,
	WorkClassType,
} from '../fair/types.ts';
import { AdmissionWaitLimitError } from './admission.ts';
import type { AdmissionCancellation, AdmissionLease, AdmissionLimits, AdmissionRequest } from './types.ts';

export { AdmissionWaitLimitError };

/** What a caller asks a fair pool for. */
export interface FairRequestType {
	/** The tenant scope, `/` separated, such as `acme/sales`. */
	readonly scope: string;
	/** Units of each resource, all reserved together. Omit for a request that only takes a turn. */
	readonly demand?: AdmissionRequest;
	/** Priority band, 1 first to 5 last. Default 3. A scope's `topBand` can lower it. */
	readonly band?: BandType;
	/** Default `start`. `continue` goes before new work of the same scope. */
	readonly class?: WorkClassType;
	/** Shared limit keys, at most 4. Limit them with `configureConstraint()`. */
	readonly constraints?: readonly string[];
	/** A name for `explain()`. Unique among waiting and held requests. Default: a new UUID. */
	readonly id?: string;
}

/** A lease from a fair pool. */
export interface FairLeaseType extends AdmissionLease {
	/** The request's ID. */
	readonly id: string;
	/** The band it ran in, after any lowering or promotion. */
	readonly band: BandType;
	/** Milliseconds it waited, by the pool's clock. */
	readonly waitedMs: number;
}

/** Options of {@link create}. */
export interface FairPoolOptionsType {
	/** Most requests that may wait at once. Default 1,000. Zero turns waiting off. */
	readonly maximumPending?: number;
	/** Band weights, or `strict`. See `@okikio/scheduler/fair`. Default `weighted`. */
	readonly bands?: 'weighted' | 'strict' | readonly [number, number, number, number, number];
	/** Wait before a strict-band request moves up one band. Default 30,000 ms. */
	readonly promoteAfterMs?: number;
	/** The age sweep. Default: every 16th start takes a request older than 60,000 ms. */
	readonly sweep?: { readonly every?: number; readonly ageLimitMs?: number };
	/** Current time in milliseconds. Default `performance.now`. */
	readonly now?: () => number;
}

/** Live state of a fair pool. */
export interface FairPoolSnapshotType {
	/** Limits given to `create()`. */
	readonly capacity: AdmissionLimits;
	/** Units no lease holds. */
	readonly available: AdmissionLimits;
	/** Requests that wait. */
	readonly queuedRequests: number;
	/** The scheduler tree, with shares and counters. */
	readonly tree: FairSnapshotType;
}

/** A fair capacity pool. Opaque: pass it to the functions of this module. */
export interface FairPool {
	/** Limits given to `create()`. */
	readonly limits: AdmissionLimits;
}

interface Waiter {
	readonly id: string;
	readonly request: AdmissionRequest;
	/** The units it needs, without zero entries, as a key shared by waiters of the same size. */
	readonly shape: string;
	readonly resolve: (lease: FairLeaseType) => void;
	readonly reject: (error: unknown) => void;
	readonly queuedAt: number;
	detach: (() => void) | undefined;
}

interface State {
	readonly scheduler: scheduler.FairType<Waiter>;
	readonly limits: AdmissionLimits;
	readonly waiters: Map<string, Waiter>;
	readonly held: Map<string, number>;
	/**
	 * Waiting requests by shape. A scheduler pick that finds nothing walks every waiting scope, so the pool picks only
	 * while some shape fits the free units. Most pools have a few shapes and many waiters.
	 */
	readonly shapes: Map<string, { readonly demand: AdmissionRequest; count: number }>;
	readonly maximumPending: number;
	readonly now: () => number;
	/** The fastest configured rate per scope or constraint key, in starts per second. */
	readonly rates: Map<string, number>;
	timer: ReturnType<typeof setTimeout> | undefined;
	draining: boolean;
}

const states = new WeakMap<FairPool, State>();

/**
 * Create a fair pool with the given units per resource.
 *
 * @throws {TypeError} A limit is not a non-negative safe integer.
 */
export function create(limits: AdmissionLimits, options: FairPoolOptionsType = {}): FairPool {
	const capacity = normalize(limits, 'capacity limit');
	const maximumPending = options.maximumPending ?? 1000;
	if (!Number.isSafeInteger(maximumPending) || maximumPending < 0) {
		throw new RangeError('Fair pool maximumPending must be a non-negative safe integer.');
	}
	const now = options.now ?? (() => performance.now());
	// The scheduler needs a positive total; a resource with no units can only serve requests that ask for none of it.
	const positive = Object.fromEntries(Object.entries(capacity).filter(([, total]) => total > 0));
	const pool: FairPool = Object.freeze({ limits: capacity });
	states.set(pool, {
		limits: capacity,
		scheduler: scheduler.create<Waiter>({
			capacity: positive,
			now,
			...(options.bands === undefined ? {} : { bands: options.bands }),
			...(options.promoteAfterMs === undefined ? {} : { promoteAfterMs: options.promoteAfterMs }),
			...(options.sweep === undefined ? {} : { sweep: options.sweep }),
		}),
		waiters: new Map(),
		held: new Map(Object.keys(capacity).map((name) => [name, 0])),
		shapes: new Map(),
		maximumPending,
		now,
		rates: new Map(),
		timer: undefined,
		draining: false,
	});
	return pool;
}

/**
 * Wait for a fair turn, then reserve every unit of `request.demand` together.
 *
 * Cancellation before the turn rejects with the signal's reason and reserves nothing. The caller owns the lease and
 * must release it or dispose of it.
 *
 * @throws {RangeError} The demand names an unknown resource or asks for more than the pool has.
 * @throws {AdmissionWaitLimitError} `maximumPending` requests already wait.
 */
export async function acquire(
	pool: FairPool,
	request: FairRequestType,
	cancellation?: AdmissionCancellation,
): Promise<FairLeaseType> {
	const state = stateFor(pool);
	const demand = possible(pool, normalize(request.demand ?? {}, 'capacity request'));
	const signal = cancellation === undefined ? undefined : 'signal' in cancellation ? cancellation.signal : cancellation;
	signal?.throwIfAborted();
	if (state.waiters.size >= state.maximumPending) {
		// Without waiting room, a request may still start at once when nothing else waits.
		const lease = state.waiters.size === 0 ? tryAcquire(pool, request) : undefined;
		if (lease !== undefined) return lease;
		throw new AdmissionWaitLimitError(state.maximumPending);
	}
	return await new Promise<FairLeaseType>((resolve, reject) => {
		const waiter: Waiter = {
			id: request.id ?? crypto.randomUUID(),
			request: demand,
			shape: shapeOf(demand),
			resolve,
			reject,
			queuedAt: state.now(),
			detach: undefined,
		};
		enqueue(state, request, waiter);
		if (signal !== undefined) {
			const abort = () => {
				if (!state.scheduler.remove(waiter.id)) return;
				forget(state, waiter);
				waiter.detach?.();
				reject(signal.reason);
				drain(state);
			};
			signal.addEventListener('abort', abort, { once: true });
			waiter.detach = () => signal.removeEventListener('abort', abort);
			// Abort may race listener registration. Recheck after the waiter is visible.
			if (signal.aborted) return abort();
		}
		drain(state);
	});
}

/**
 * Reserve now, or return `undefined` without waiting. It never passes a waiting request: when any request waits,
 * it returns `undefined` even if this one would fit.
 *
 * @throws {RangeError} The demand names an unknown resource or asks for more than the pool has.
 */
export function tryAcquire(pool: FairPool, request: FairRequestType): FairLeaseType | undefined {
	const state = stateFor(pool);
	const demand = possible(pool, normalize(request.demand ?? {}, 'capacity request'));
	if (state.waiters.size !== 0) return undefined;
	let granted: FairLeaseType | undefined;
	const waiter: Waiter = {
		id: request.id ?? crypto.randomUUID(),
		request: demand,
		shape: shapeOf(demand),
		resolve: (lease) => granted = lease,
		reject: () => {},
		queuedAt: state.now(),
		detach: undefined,
	};
	enqueue(state, request, waiter);
	drain(state);
	if (granted === undefined && state.scheduler.remove(waiter.id)) forget(state, waiter);
	reschedule(state);
	return granted;
}

/** Set or clear the weight and limits of a scope. See `NodePolicyType`. Waiters are served again at once. */
export function configure(pool: FairPool, scope: string, policy: NodePolicyType | undefined): void {
	const state = stateFor(pool);
	state.scheduler.configure(scope, policy);
	track(state, `scope:${scope}`, policy);
	drain(state);
}

/** Set or clear the limits of a shared constraint key. Waiters are served again at once. */
export function configureConstraint(pool: FairPool, key: string, policy: ConstraintPolicyType | undefined): void {
	const state = stateFor(pool);
	state.scheduler.configureConstraint(key, policy);
	track(state, `constraint:${key}`, policy);
	drain(state);
}

/** Why the request with this ID waits, or `leased` when it holds a lease. */
export function explain(pool: FairPool, id: string): ExplainType {
	return stateFor(pool).scheduler.explain(id);
}

/** Return the limits, the free units, the waiting count and the scheduler tree. */
export function snapshot(pool: FairPool): FairPoolSnapshotType {
	const state = stateFor(pool);
	return Object.freeze({
		capacity: pool.limits,
		available: available(pool, state),
		queuedRequests: state.waiters.size,
		tree: state.scheduler.snapshot(),
	});
}

/** Queue a waiter in the scheduler. The scheduler checks the scope, band and constraint keys. */
function enqueue(state: State, request: FairRequestType, waiter: Waiter): void {
	if (state.waiters.has(waiter.id)) throw new scheduler.FairItemError(`Request ${waiter.id} already waits.`);
	state.scheduler.add({
		id: waiter.id,
		scope: request.scope,
		demand: Object.fromEntries(Object.entries(waiter.request).filter(([, units]) => units > 0)),
		value: waiter,
		...(request.band === undefined ? {} : { band: request.band }),
		...(request.class === undefined ? {} : { class: request.class }),
		...(request.constraints === undefined ? {} : { constraints: request.constraints }),
	});
	state.waiters.set(waiter.id, waiter);
	const shape = state.shapes.get(waiter.shape);
	if (shape === undefined) {
		state.shapes.set(waiter.shape, {
			demand: Object.fromEntries(Object.entries(waiter.request).filter(([, units]) => units > 0)),
			count: 1,
		});
	} else shape.count += 1;
}

/** Drop a waiter that left the queue, by a grant, a cancellation or a refused `tryAcquire()`. */
function forget(state: State, waiter: Waiter): void {
	state.waiters.delete(waiter.id);
	const shape = state.shapes.get(waiter.shape)!;
	if (--shape.count === 0) state.shapes.delete(waiter.shape);
}

/** Whether some waiting shape fits the free units. */
function fits(state: State, limits: AdmissionLimits): boolean {
	for (const { demand } of state.shapes.values()) {
		if (Object.entries(demand).every(([name, units]) => limits[name]! - state.held.get(name)! >= units)) return true;
	}
	return false;
}

/** A stable key of the non-zero units of a request. */
function shapeOf(request: AdmissionRequest): string {
	return JSON.stringify(Object.entries(request).filter(([, units]) => units > 0).sort(([a], [b]) => a < b ? -1 : 1));
}

/**
 * Start every waiter the scheduler picks now, in its fair order. A release inside a resolve callback runs after
 * this pass, not inside it.
 */
function drain(state: State): void {
	if (state.draining) return;
	state.draining = true;
	try {
		// One pick at a time: after each start the free units change, and a pick that finds nothing is the costly case.
		while (state.waiters.size > 0 && fits(state, state.limits)) {
			const [lease] = state.scheduler.take({}, 1);
			if (lease === undefined) break;
			grant(state, lease);
		}
	} finally {
		state.draining = false;
	}
	reschedule(state);
}

/** Turn a scheduler lease into the caller's lease. */
function grant(state: State, taken: LeaseType<Waiter>): void {
	const waiter = taken.item.value;
	forget(state, waiter);
	waiter.detach?.();
	for (const [name, units] of Object.entries(waiter.request)) state.held.set(name, state.held.get(name)! + units);
	let released = false;
	const release = () => {
		if (released) return;
		released = true;
		for (const [name, units] of Object.entries(waiter.request)) state.held.set(name, state.held.get(name)! - units);
		state.scheduler.settle(taken, Math.max(0, state.now() - taken.takenAt));
		drain(state);
	};
	waiter.resolve(Object.freeze({
		id: waiter.id,
		request: waiter.request,
		band: taken.band,
		waitedMs: Math.max(0, taken.takenAt - waiter.queuedAt),
		release,
		[Symbol.asyncDispose]: async () => release(),
	}));
}

/**
 * Wake the pool when a rate limit may let a waiter start. Capacity is freed by `release()`, which drains by itself,
 * so only rates need a timer. Asking the scheduler why each waiter waits costs a walk per waiter, so the pool instead
 * retries after the shortest rate interval it was given, while requests still wait.
 */
function reschedule(state: State): void {
	if (state.waiters.size === 0 || state.rates.size === 0) {
		if (state.timer !== undefined) clearTimeout(state.timer);
		state.timer = undefined;
		return;
	}
	if (state.timer !== undefined) return;
	let interval = Infinity;
	for (const perSecond of state.rates.values()) interval = Math.min(interval, 1000 / perSecond);
	state.timer = setTimeout(() => {
		state.timer = undefined;
		drain(state);
	}, Math.max(1, Math.ceil(interval)));
}

/** Record the fastest rate a policy sets, so `reschedule()` knows how soon to retry. */
function track(state: State, key: string, policy: NodePolicyType | ConstraintPolicyType | undefined): void {
	const rates = [policy?.rate?.perSecond, (policy as NodePolicyType | undefined)?.inherit?.rate?.perSecond]
		.filter((rate): rate is number => rate !== undefined && rate > 0);
	if (rates.length === 0) state.rates.delete(key);
	else state.rates.set(key, Math.max(...rates));
}

function available(pool: FairPool, state: State): AdmissionLimits {
	return Object.freeze(
		Object.fromEntries(Object.entries(pool.limits).map(([name, total]) => [name, total - state.held.get(name)!])),
	);
}

/** Reject a request that could never fit, before it waits. */
function possible(pool: FairPool, request: AdmissionRequest): AdmissionRequest {
	for (const [name, units] of Object.entries(request)) {
		if (!Object.hasOwn(pool.limits, name)) throw new RangeError(`Unknown resource capacity: ${name}.`);
		if (units > pool.limits[name]!) {
			throw new RangeError(
				`Resource request for ${name} exceeds capacity: requested ${units}, capacity ${pool.limits[name]}.`,
			);
		}
	}
	return request;
}

/** Copy non-negative integer units, so a caller cannot change them later. */
function normalize(value: Readonly<Record<string, number>>, name: string): AdmissionLimits {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new TypeError(`${name} must be a plain object.`);
	}
	const entries: Array<readonly [string, number]> = [];
	for (const [key, amount] of Object.entries(value)) {
		if (key.length === 0) throw new TypeError(`${name} names must not be empty.`);
		if (!Number.isSafeInteger(amount) || amount < 0) {
			throw new TypeError(`${name} ${JSON.stringify(key)} must be a non-negative safe integer.`);
		}
		entries.push([key, amount]);
	}
	return Object.freeze(Object.fromEntries(entries));
}

function stateFor(pool: FairPool): State {
	const state = states.get(pool);
	if (state === undefined) throw new TypeError('This pool was not made by capacity/fair create().');
	return state;
}
