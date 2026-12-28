/**
 * Place a new job in the fairness tree: choose its leaf, lane and class, and save the tree nodes it needs.
 *
 * ```text
 * run scope   acme/sales      the run's partition path, part of its dedupe key
 * suffix      op/42           optional segments an activity adds below it
 * priority    1               the run's requested band
 * top_band    2 on acme       the most restrictive grant on the path (3 when none is set)
 *
 * leaf        band:2/acme/sales/op/42   the band is max(priority, top band): 1 is lowered to 2
 * ```
 *
 * The leaf is decided when the job is saved, so a later grant changes only later jobs. None of these values is part
 * of a dedupe key or of an instruction digest.
 *
 * @module
 */
import { ExecutionError, partition } from '@okikio/workflow';
import type { IdentityType } from '@okikio/workflow';
import { claim, scopes } from './statements/mod.ts';
import { exec, one, type RunType, type Tx } from './queries.ts';

/** Where a new job waits and what a claim charges for it. These are the fairness columns of `jobs`. */
export interface PlaceType {
	/** The tree node that holds the job, such as `band:3/acme/sales`. */
	readonly leaf: string;
	/** What a host must serve to run it, as `<kind>:<id>@<version>`. */
	readonly lane: string;
	/** `start` for the first job of a run, `continue` for later work of a started run. */
	readonly class: 'start' | 'continue';
	/** Units held while it runs, per dimension. */
	readonly demand: Readonly<Record<string, number>>;
	/** Shared limit keys, at most 4. */
	readonly constraints: readonly string[];
}

/** Options of one job that change only where it waits. */
export interface PlaceOptionsType {
	/** Scope segments below the run's scope, such as `op/42`. */
	readonly scope?: string;
	/** Units held while it runs. Default `{ slot: 1 }`. */
	readonly demand?: Readonly<Record<string, number>>;
	/** Shared limit keys, at most 4. */
	readonly constraints?: readonly string[];
	/** Whether this is the first job of its run. */
	readonly start?: boolean;
}

/** The lane of a definition: `<kind>:<id>@<version>`. The migration of revision 4 writes the same text in SQL. */
export function lane(definition: IdentityType): string {
	return `${definition.kind}:${definition.id}@${definition.version}`;
}

/** `path` and each of its prefixes, with `''` for the namespace first. */
export function prefixes(path: string): string[] {
	if (path === '') return [''];
	const segments = path.split('/');
	return ['', ...segments.map((_, index) => segments.slice(0, index + 1).join('/'))];
}

/**
 * Choose the leaf of a new job of `run`, save the tree nodes from the root to that leaf, and return its fairness
 * columns. An activity scope that would make the path break the scope rules fails with `activity_scope`.
 */
export async function place(
	namespace: string,
	transaction: Tx,
	run: RunType,
	definition: IdentityType,
	options: PlaceOptionsType = {},
): Promise<PlaceType> {
	let path: string;
	try {
		path = partition.below(run.scope, options.scope);
	} catch (error) {
		if (!partition.isScopeError(error)) throw error;
		throw new ExecutionError('activity_scope', `The activity scope breaks the scope path rules: ${error.message}`);
	}
	// The band of the grant on the scope, not of the activity suffix: a run cannot raise its band by adding segments.
	const top = (await one(transaction, scopes.topBand(namespace, prefixes(run.scope))))?.band ?? partition.DefaultBand;
	const band = Math.max(run.priority, top);
	const leaf = `band:${band}/${path}`;
	// The queue node `<leaf>/.` holds the jobs, so a scope with child scopes competes with them as one more child.
	await exec(transaction, scopes.ensure(namespace, scopes.nodes(claim.queue(leaf))));
	return Object.freeze({
		leaf,
		lane: lane(definition),
		class: options.start ? 'start' : 'continue',
		demand: partition.demand(options.demand),
		constraints: partition.constraints(options.constraints),
	});
}
