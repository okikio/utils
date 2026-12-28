/**
 * Scope and constraint limits inside a fair claim. Each limit is checked where it applies:
 *
 * ```text
 * frontier   paused scope, or a rate with no start due        whole subtree passed over for the batch
 * leaf       scope on the path at max_active, or locked now    that scope's node passed over for the batch
 * job        a constraint key paused, at max_active or no start due, or locked now   this job passed over
 * take       one start recorded on every rate on the path and on each key
 * ```
 *
 * Every limit on a path applies, so a child scope never exceeds its parent. Active counts come from `jobs`, so nothing
 * can drift. A limited row is locked with `SKIP LOCKED` before it is counted or spent, so the count is exact and two
 * claims never wait for each other on it.
 *
 * @module
 */
import { limits } from './statements/mod.ts';
import { exec, one, rows, type Tx } from './queries.ts';
import { prefixes } from './fairness.ts';

/** The stored limits of one scope or key. */
export interface PolicyType {
	readonly maxActive: number | null;
	readonly rateMilli: number | null;
	readonly burst: number | null;
	readonly paused: boolean;
	/** Milliseconds until the rate's next start is free; 0 when idle. */
	readonly wait: number;
}

/** Milliseconds one start uses on a rate of `rateMilli` starts per 1000 seconds. */
export function emission(rateMilli: number): number {
	return 1_000_000 / rateMilli;
}

/** Whether a rate allows a start now, given how far its next free start is ahead. */
export function due(policy: Pick<PolicyType, 'rateMilli' | 'burst'>, wait: number): boolean {
	if (policy.rateMilli === null) return true;
	return wait <= emission(policy.rateMilli) * ((policy.burst ?? 1) - 1);
}

/** Read policies by path, or up to the given limit for a wide queue. */
export async function scopePolicies(transaction: Tx, namespace: string, paths: readonly string[] | { limit: number }) {
	const found = await rows(transaction, limits.policies(namespace, paths));
	return new Map(found.map((row) => [row.path, row]));
}

/** Whether a scope is held for the whole batch: paused, or its rate has no start due. */
export function held(policy: PolicyType): boolean {
	return policy.paused || !due(policy, policy.wait);
}

/**
 * Check pauses and limits from the namespace down to the run scope. Returns the rate scopes to spend
 * after a take, or the first scope that holds the path now.
 */
export async function admitPath(
	transaction: Tx,
	namespace: string,
	scope: string,
	policies: ReadonlyMap<string, PolicyType>,
): Promise<{ readonly spend: string[] } | { readonly blocked: string }> {
	const spend: string[] = [];
	for (const path of prefixes(scope)) {
		const policy = policies.get(path);
		// A sweep reads old jobs directly, including leaves skipped by the tree walk.
		if (policy?.paused) return { blocked: path };
		if (policy === undefined || (policy.maxActive === null && policy.rateMilli === null)) continue;
		const locked = await one(transaction, limits.lockScope(namespace, path));
		if (locked === undefined || !due(policy, locked.wait)) return { blocked: path };
		if (policy.maxActive !== null) {
			const active = (await one(transaction, limits.scopeActive(namespace, path)))!.count;
			if (active >= policy.maxActive) return { blocked: path };
		}
		if (policy.rateMilli !== null) spend.push(path);
	}
	return { spend };
}

/** Check a job's constraint keys. Returns the keys to spend after a take, or `undefined` when one holds the job. */
export async function admitKeys(
	transaction: Tx,
	namespace: string,
	keys: readonly string[],
): Promise<string[] | undefined> {
	if (keys.length === 0) return [];
	const policies = await rows(transaction, limits.keyPolicies(namespace, [...keys].sort()));
	const spend: string[] = [];
	for (const policy of policies) {
		if (policy.paused) return undefined;
		if (policy.maxActive === null && policy.rateMilli === null) continue;
		const locked = await one(transaction, limits.lockKey(namespace, policy.key));
		if (locked === undefined || !due(policy, locked.wait)) return undefined;
		if (policy.maxActive !== null) {
			const active = (await one(transaction, limits.keyActive(namespace, policy.key)))!.count;
			if (active >= policy.maxActive) return undefined;
		}
		if (policy.rateMilli !== null) spend.push(policy.key);
	}
	return spend;
}

/** Record one start on each rate a take used. */
export async function spend(
	transaction: Tx,
	namespace: string,
	used: { readonly scopes: readonly string[]; readonly keys: readonly string[] },
	scopePolicy: ReadonlyMap<string, PolicyType>,
): Promise<void> {
	for (const path of used.scopes) {
		await exec(transaction, limits.spendScope(namespace, path, emission(scopePolicy.get(path)!.rateMilli!)));
	}
	if (used.keys.length === 0) return;
	const keys = await rows(transaction, limits.keyPolicies(namespace, used.keys));
	for (const key of keys) await exec(transaction, limits.spendKey(namespace, key.key, emission(key.rateMilli!)));
}

/** The limits of one constraint key in this store. Every field is optional; a field left out has no limit. */
export interface KeyPolicyType {
	/** Most live claims at once. */
	readonly maxActive?: number;
	/** Most starts per second, with `burst` starts at once after an idle period (GCRA). */
	readonly rate?: { readonly perSecond: number; readonly burst: number };
	/** Hold every job until set to `false` again. */
	readonly paused?: boolean;
}

/** The policy of one scope in this store. Floors, ceilings and `inherit` are not stored yet. */
export interface ScopePolicyType extends KeyPolicyType {
	/** Share among siblings with work, in milli-units from 1 to 1,000,000: 1000 is 1.0, the default. */
	readonly weight?: number;
	/** The first band this scope may use; default 3. The most restrictive value on a path wins. */
	readonly topBand?: 1 | 2 | 3 | 4 | 5;
}

/** Throw `RangeError` for a policy field outside its range, and return the stored row values. */
export function limitsOf(policy: KeyPolicyType): limits.LimitsType {
	if (policy.maxActive !== undefined && (!Number.isSafeInteger(policy.maxActive) || policy.maxActive < 0)) {
		throw new RangeError('maxActive must be a whole number of 0 or more.');
	}
	let rateMilli: number | null = null, burst: number | null = null;
	if (policy.rate !== undefined) {
		const { perSecond } = policy.rate;
		if (!(perSecond > 0) || !Number.isFinite(perSecond)) throw new RangeError('rate.perSecond must be above 0.');
		if (!Number.isSafeInteger(policy.rate.burst) || policy.rate.burst < 1) {
			throw new RangeError('rate.burst must be a whole number of 1 or more.');
		}
		rateMilli = Math.max(1, Math.round(perSecond * 1000));
		burst = policy.rate.burst;
	}
	return { maxActive: policy.maxActive ?? null, rateMilli, burst, paused: policy.paused ?? false };
}

/** The stored row values of a scope policy, checked. */
export function scopeOf(policy: ScopePolicyType) {
	const weight = policy.weight ?? 1000;
	if (!Number.isSafeInteger(weight) || weight < 1 || weight > 1_000_000) {
		throw new RangeError('weight must be a whole number from 1 to 1,000,000.');
	}
	if (policy.topBand !== undefined && ![1, 2, 3, 4, 5].includes(policy.topBand)) {
		throw new RangeError('topBand must be 1 to 5.');
	}
	return { ...limitsOf(policy), weight, topBand: policy.topBand ?? null };
}
