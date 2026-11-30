/**
 * Dominant resource fairness (DRF) cost. A job that holds 2 of 8 proxies and 1 of 64 slots mostly uses proxies, so it
 * is charged for a quarter of the pool, not for one slot. The cost is its largest share of any dimension, scaled to an
 * integer so passes stay exact.
 *
 * When the job ends, `correct()` moves the charge toward the time it really held its units. Without this, a tenant
 * whose jobs run long would use more time than its share. The correction is bounded, so one slow job cannot freeze a
 * tenant.
 * @module
 */

/** Cost units for a job that holds the whole capacity of one dimension. */
export const Scale = 1024;

/** The default demand of an item that does not declare one. */
export const DefaultDemand: Readonly<Record<string, number>> = Object.freeze({ slot: 1 });

/**
 * Charge for one job: `ceil(Scale * max over dimensions of demand / capacity)`, at least 1.
 *
 * ```ts
 * cost({ proxy: 2, slot: 1 }, { proxy: 8, slot: 64 }); // 256
 * ```
 */
export function cost(demand: Readonly<Record<string, number>>, capacity: Readonly<Record<string, number>>): number {
	let share = 0;
	for (const [dimension, units] of Object.entries(demand)) {
		const total = capacity[dimension];
		if (total === undefined || total <= 0) continue;
		share = Math.max(share, units / total);
	}
	return Math.max(1, Math.ceil(Scale * share));
}

/**
 * The change to apply to a settled job's charge. `expectedMs` is the moving average held time of its group.
 * The result is between `1 - charged` (so the final charge stays at least 1) and `8 * charged`.
 */
export function correct(charged: number, heldMs: number, expectedMs: number): number {
	if (!(expectedMs > 0) || !Number.isFinite(heldMs) || heldMs < 0) return 0;
	const actual = charged * heldMs / expectedMs;
	return Math.min(8 * charged, Math.max(1 - charged, Math.round(actual - charged)));
}

/** Update a moving average of held time. The first observation sets it. */
export function average(previous: number | undefined, heldMs: number): number {
	return previous === undefined ? heldMs : previous * 0.8 + heldMs * 0.2;
}
