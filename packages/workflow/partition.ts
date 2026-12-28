/**
 * Check the fair-scheduling options of a submission or an activity before they are saved.
 *
 * A run's `scope` is its partition path, such as `acme/sales/emea`. Each prefix is a tenant: an organization, a
 * department, a team. A fair store shares workers among tenants by these paths. The other options only change how a
 * store orders and limits work; they are not part of a run's dedupe key, so a resubmission with other values returns
 * the saved run unchanged.
 *
 * | Option | Rule |
 * | --- | --- |
 * | `scope` | A scope path: 1 to 8 segments joined by `/`, at most 256 characters. See `@okikio/scheduler/fair`. |
 * | `priority` | A band, 1 (first) to 5 (last). Default 3. A store lowers it to the scope's `topBand`. |
 * | `demand` | Units held while the work runs, per dimension, such as `{ slot: 1, memory_mib: 300 }`. Default `{ slot: 1 }`. |
 * | `constraints` | At most 4 shared limit keys, such as `host:example.com`. |
 * | activity `scope` | Segments added below the run's scope, such as `op/42`. It can never replace the run's scope. |
 *
 * ```ts
 * import { partition } from '@okikio/workflow';
 * partition.scope('acme/sales'); // 'acme/sales'
 * partition.priority(2); // 2
 * partition.demand({ slot: 1, tab: 1 }); // { slot: 1, tab: 1 }
 * partition.scope('acme//sales'); // throws ScopeError
 * ```
 *
 * @module
 */
import { formatScope, parseScope, ScopeError } from '@okikio/scheduler/fair';
import type { BandType } from '@okikio/scheduler/fair/types';

export { ScopeError };
export type { BandType };

/** The band of work that does not ask for one. */
export const DefaultBand: BandType = 3;

/** Most dimensions in one demand. */
export const MaximumDimensions = 16;

/** Most shared limit keys on one job. */
export const MaximumConstraints = 4;

/** Most characters in one shared limit key. */
export const MaximumKey = 256;

/** Most units of one dimension. A demand counts units, so it is a whole number. */
export const MaximumUnits = 1_000_000_000;

// deno-lint-ignore no-control-regex -- rejecting control characters is the point
const Control = /[\u0000-\u001f\u007f-\u009f]/u;
const Dimension = /^[a-z][a-z0-9_]{0,63}$/u;

/** Return `value` as a scope path. Throws `ScopeError` when it breaks a rule. */
export function scope(value: string): string {
	return formatScope(parseScope(value));
}

/**
 * Return the scope of an activity: the run's scope with `suffix` below it. The result must still be a valid scope,
 * so a run near the length or depth limit cannot add segments. Throws `ScopeError`.
 */
export function below(run: string, suffix?: string): string {
	if (suffix === undefined) return scope(run);
	return formatScope([...parseScope(run), ...parseScope(suffix)]);
}

/** Return `value` as a band, or the default band when it is `undefined`. Throws `RangeError` for any other value. */
export function priority(value: unknown): BandType {
	if (value === undefined) return DefaultBand;
	if (value === 1 || value === 2 || value === 3 || value === 4 || value === 5) return value;
	throw new RangeError('A priority must be 1, 2, 3, 4 or 5.');
}

/**
 * Return a frozen copy of `value` as a demand. Each key is a lowercase dimension name and each value a whole number of
 * units from 0 to {@link MaximumUnits}. `undefined` is `{ slot: 1 }`. Throws `RangeError` or `TypeError`.
 */
export function demand(value: unknown): Readonly<Record<string, number>> {
	if (value === undefined) return Object.freeze({ slot: 1 });
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new TypeError('A demand must be an object of units per dimension.');
	}
	const entries = Object.entries(value);
	if (entries.length === 0 || entries.length > MaximumDimensions) {
		throw new RangeError(`A demand must name 1 to ${MaximumDimensions} dimensions.`);
	}
	for (const [key, units] of entries) {
		if (!Dimension.test(key)) throw new RangeError(`Demand dimension ${JSON.stringify(key)} is not a lowercase name.`);
		if (!Number.isSafeInteger(units) || (units as number) < 0 || (units as number) > MaximumUnits) {
			throw new RangeError(`Demand of ${key} must be a whole number from 0 to ${MaximumUnits}.`);
		}
	}
	return Object.freeze(Object.fromEntries(entries.sort(([a], [b]) => {
		if (a < b) return -1;
		return a > b ? 1 : 0;
	})));
}

/**
 * Return a frozen, sorted copy of `value` as shared limit keys. At most {@link MaximumConstraints} distinct keys,
 * each 1 to {@link MaximumKey} characters with no control characters. `undefined` is no keys. Throws `RangeError`.
 */
export function constraints(value: unknown): readonly string[] {
	if (value === undefined) return Object.freeze([]);
	if (!Array.isArray(value)) throw new TypeError('Constraints must be an array of keys.');
	const keys = [...new Set(value)];
	if (keys.length !== value.length) throw new RangeError('Constraint keys must be distinct.');
	if (keys.length > MaximumConstraints) {
		throw new RangeError(`A job may name at most ${MaximumConstraints} constraints.`);
	}
	for (const key of keys) {
		if (typeof key !== 'string' || key.length === 0 || key.length > MaximumKey || Control.test(key)) {
			throw new RangeError(`A constraint key must be 1 to ${MaximumKey} characters with no control characters.`);
		}
	}
	return Object.freeze(keys.sort());
}

/** Whether `error` is a scope path error. */
export function isScopeError(error: unknown): error is ScopeError {
	return error instanceof ScopeError;
}
