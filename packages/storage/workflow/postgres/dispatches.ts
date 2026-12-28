/**
 * Per-minute claim aggregates for operators. A fair claim batch calls {@link record} once at its end, so the write
 * costs one statement per batch, not one per job.
 *
 * ```text
 * taken jobs ──► scope prefixes, up to 3 segments ──► one row per prefix and minute:
 *   band:3/acme/sales/emea/op/7      ''  acme  acme/sales  acme/sales/emea      dispatched, cost, wait sum, wait max
 * ```
 *
 * Only the first 3 levels are kept, so a namespace with many tenants writes a bounded number of rows per batch.
 *
 * @module
 */
import { operations } from './statements/mod.ts';
import { exec, type Tx } from './queries.ts';
import { prefixes } from './fairness.ts';

/** Scope segments kept in the aggregates. */
export const depth = 3;

/** Rows each scope and minute is spread over. */
export const shards = 16;

/** Days an aggregate row is kept. */
export const days = 14;

/** One job a batch took. */
export interface TakenType {
	/** The job's leaf, such as `band:3/acme/sales`, or `null` for a job without one. */
	readonly leaf: string | null;
	/** The cost the claim charged. */
	readonly cost: number;
	/** When the job became available, in epoch milliseconds. */
	readonly head: number;
}

/** The scope prefixes of a leaf that the aggregates keep: `''` and the first {@link depth} segments. */
export function scopesOf(leaf: string | null): string[] {
	if (leaf === null) return [''];
	const scope = leaf.slice(leaf.indexOf('/') + 1);
	return prefixes(scope).slice(0, depth + 1);
}

/** Sum the jobs of one batch per scope prefix. `now` is in epoch milliseconds. */
export function sum(taken: readonly TakenType[], now: number): operations.DispatchType[] {
	const totals = new Map<string, { dispatched: number; cost: number; waitSum: number; waitMax: number }>();
	for (const job of taken) {
		const wait = Math.round(Math.max(0, now - job.head) * 1_000_000);
		for (const scope of scopesOf(job.leaf)) {
			const row = totals.get(scope) ?? { dispatched: 0, cost: 0, waitSum: 0, waitMax: 0 };
			row.dispatched += 1;
			row.cost += job.cost;
			row.waitSum += wait;
			row.waitMax = Math.max(row.waitMax, wait);
			totals.set(scope, row);
		}
	}
	return [...totals].map(([scope, row]) => ({ scope, ...row }));
}

/** Add one batch's taken jobs to the aggregates. Does nothing when the batch took none. */
export async function record(transaction: Tx, namespace: string, taken: readonly TakenType[]): Promise<void> {
	if (taken.length === 0) return;
	await exec(transaction, operations.record(namespace, sum(taken, Date.now()), Math.floor(Math.random() * shards)));
}
