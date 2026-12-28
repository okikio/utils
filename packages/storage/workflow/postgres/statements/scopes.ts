/**
 * Statements of the fairness tree: node rows and the stored scope values they come from.
 *
 * A job's leaf, such as `band:3/acme/sales`, is a path of tree nodes. {@link nodes} lists the leaf and every ancestor,
 * root first, and {@link ensure} saves the missing ones. A node row only holds stride state, so creating one early or
 * twice is harmless. Scope policy is in the `scopes` table, keyed by the scope path without its band.
 *
 * ```ts
 * nodes('band:3/acme/sales');
 * // [{ path: '', parent: null, depth: 0 }, { path: 'band:3', parent: '', depth: 1 },
 * //  { path: 'band:3/acme', parent: 'band:3', depth: 2 }, { path: 'band:3/acme/sales', parent: 'band:3/acme', depth: 3 }]
 * ```
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { fn } from '@okikio/sql/postgres';
import { jobs, nodes as tree, pending, runs, scopes } from '../schema/mod.ts';

const r = runs.c;
const j = jobs.c;

/** One node of the fairness tree: its path, its parent's path and its depth. The root has path `''` and depth 0. */
export interface NodeType {
	/** `/` separated, such as `band:3/acme`. */
	readonly path: string;
	/** `null` only for the root. */
	readonly parent: string | null;
	/** 0 for the root, 1 for a band, 2 for the first scope segment. */
	readonly depth: number;
}

/** The node `leaf` and each of its ancestors, root first. `leaf` is a `/` separated path; `''` is the root alone. */
export function nodes(leaf: string): NodeType[] {
	const found: NodeType[] = [{ path: '', parent: null, depth: 0 }];
	if (leaf === '') return found;
	const segments = leaf.split('/');
	for (let depth = 1; depth <= segments.length; depth++) {
		found.push({ path: segments.slice(0, depth).join('/'), parent: found[depth - 1]!.path, depth });
	}
	return found;
}

/** Save the nodes that are missing. Rows that exist keep their passes. */
export function ensure(namespace: string, list: readonly NodeType[]) {
	return sql.insert(tree, list.map((node) => ({ namespace, ...node }))).onConflict({ action: 'nothing' });
}

/**
 * The most restrictive `top_band` set on any of `paths`: the largest band number, or `null` when none is set. Pass a
 * scope path and each of its prefixes, including `''` for the namespace.
 */
export function topBand(namespace: string, paths: readonly string[]) {
	const s = scopes.c;
	return sql.select({ band: fn.max(s.top_band) }).from(scopes).where(s.namespace.eq(namespace), s.path.in(paths));
}

/** Up to `limit` distinct stored run scopes after `after`, in order, so a large table is read in pages. */
export function values(after: string, limit: number) {
	return sql.select({ scope: r.scope }).from(runs).where(r.scope.gt(after)).distinct().orderBy(r.scope).limit(limit);
}

/**
 * Replace one stored scope in every namespace. The migration uses it for scopes that break the path rules; the new value
 * must not be in use by another run with the same dedupe key, or the unique index stops the migration.
 */
export function rename(from: string, to: string) {
	return sql.update(runs, { scope: to }).where(r.scope.eq(from));
}

/** Up to `limit` distinct leaves of jobs that can still run, after the pair `after`, in order. */
export function leaves(after: { readonly namespace: string; readonly leaf: string }, limit: number) {
	return sql.select({ namespace: j.namespace, leaf: j.leaf }).from(jobs).where(
		j.leaf.isNotNull(),
		j.state.in(pending),
		sql.or(j.namespace.gt(after.namespace), sql.and(j.namespace.eq(after.namespace), j.leaf.gt(after.leaf))),
	).distinct().orderBy(j.namespace, j.leaf).limit(limit);
}
