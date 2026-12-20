/** Give each tenant branch opportunities to run actor work across storage homes. @module */
import * as fair from '@okikio/scheduler/fair';
import type { NodePolicyType } from '@okikio/scheduler/fair';
import { step } from './mod.ts';
import type { Definition, JsonValue, Store, Turn } from './mod.ts';
import { LeaseSchema, NameSchema } from './store.ts';

/** One scope's queue for a given actor definition. */
export interface Lane {
	/** The store's scope, also carried in every ticket. Register it once per worker. */
	readonly scope: string;
	/** Scheduling ancestry, for example `['acme', 'billing']`. */
	readonly tenant: readonly string[];
	/** Resolve this scope's home at the start of each turn. A turn keeps that store through settlement. */
	resolve(scope: string): Store | Promise<Store>;
}

/** Weight, pause, or limit a tenant and its descendants on this worker. */
export interface Policy {
	readonly tenant: readonly string[];
	readonly policy: NodePolicyType;
}

/** The selected scope and its turn. Undefined means the scheduler currently permits no pick. */
export interface Pick {
	readonly scope: string;
	readonly turn: Turn;
}

/** Resolve one store, then run at most one actor turn. Call again to sweep the other lanes. */
export interface Worker {
	step(): Promise<Pick | undefined>;
}

/** Validate segments consistently in both scheduler implementations. */
function path(tenant: readonly string[]): readonly string[] {
	if (tenant.length === 0 || tenant.length > 6) throw new RangeError('Supply one to six tenant segments.');
	return tenant.map((segment) => {
		if (NameSchema.parse(segment).includes('/')) throw new TypeError('Tenant segments cannot contain a slash.');
		return segment;
	});
}

/**
 * Run one actor definition across several scopes. Weights and limits apply to this worker's
 * picks, including idle probes. Size the lane list to the scopes the worker should poll.
 * Persist work in the stores. A replacement worker starts a fresh fairness window.
 *
 * @example Serve two queues, with twice the weight for the team at acme/billing
 * ```ts
 * const worker = placement.create(Counter, {
 *   lanes: [
 *     { scope: 'bills', tenant: ['acme', 'billing'], resolve },
 *     { scope: 'notices', tenant: ['acme', 'notices'], resolve },
 *   ],
 *   policies: [{ tenant: ['acme', 'billing'], policy: { weight: 2000 } }],
 * });
 * const picked = await worker.step();
 * ```
 */
export function create<State extends JsonValue, Message extends JsonValue, Reply extends JsonValue>(
	definition: Definition<State, Message, Reply>,
	options: { readonly lanes: readonly Lane[]; readonly policies?: readonly Policy[]; readonly leaseMs?: number },
): Worker {
	const leaseMs = LeaseSchema.parse(options.leaseMs ?? 30_000);
	const scheduler = fair.create<Lane>({ capacity: { slot: 1 } });
	for (const entry of options.policies ?? []) scheduler.configure(path(entry.tenant).join('/'), entry.policy);
	for (const lane of options.lanes) {
		const scope = NameSchema.parse(lane.scope);
		scheduler.add({
			id: scope,
			scope: path(lane.tenant).join('/'),
			value: { scope, tenant: [...lane.tenant], resolve: lane.resolve },
		});
	}
	let running = false;
	return {
		async step() {
			if (running) return undefined;
			const [lease] = scheduler.take({ free: { slot: 1 } }, 1);
			if (!lease) return undefined;
			const { scope, resolve } = lease.item.value;
			running = true;
			try {
				const store = await resolve(scope);
				return { scope, turn: await step(definition, { store, scope, leaseMs }) };
			} finally {
				// A failed lookup or stale route must release the scheduler slot too.
				scheduler.settle(lease, 1);
				scheduler.add(lease.item);
				running = false;
			}
		},
	};
}
