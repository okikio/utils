/**
 * Operator controls with an audit trail. Each control names who acted and why, can check that nothing changed since
 * the operator's last read (a revision), and writes its audit row in the same transaction as the change:
 *
 * | Control | Checks | Audit |
 * | --- | --- | --- |
 * | `configureScope`, `configureConstraint` | the policy row's `revision` | `changes` |
 * | `drainHost` | the host exists | `changes` |
 * | `rerun` | the run ended and has no parent; its control `revision` | the old run's `audit` |
 * | `promote` | the job is ready; the run's control `revision` | the run's `audit` |
 * | `cancelWhere` | a hard limit of 1000 runs, and a dry run that only counts | each run’s `audit`, then a `changes` summary |
 *
 * A failed revision check throws `ExecutionError('control_conflict')` and changes nothing. The application owns who
 * may call these; the admin routes check a permission first.
 *
 * @module
 */
import { ExecutionError, type ReferenceType } from '@okikio/workflow';
import { claim, cleanups, controls, hosts, limits, operations, scopes } from './statements/mod.ts';
import { exec, one, rows, type RunType, type Tx } from './queries.ts';
import { acceptQueued, readRun, referenceOf, type StoreScopeType } from './admission.ts';
import { temporal } from '@okikio/duration/temporal';
import type { KeyPolicyType, ScopePolicyType } from './limits.ts';
import { limitsOf, scopeOf } from './limits.ts';
import { uuid } from './stored.ts';

/** Who acted, why, and optionally the revision the operator last read. */
export interface AuditType {
	/** Who made the change, such as a user ID. 1 to 256 characters. */
	readonly actor: string;
	/** Why, for the audit trail. 1 to 2048 characters. */
	readonly reason: string;
	/** The revision the operator last read. The control fails with `control_conflict` when it changed since. */
	readonly revision?: number;
}

/** Which runs `cancelWhere` selects. */
export interface CancelFilterType {
	/** A scope prefix: the scope and every scope under it. `''` is every scope. */
	readonly scope: string;
	/** Unfinished states to select. Default: all of `ready`, `advancing`, `waiting` and `blocked`. */
	readonly states?: readonly ('ready' | 'advancing' | 'waiting' | 'blocked')[];
	/** Only runs of this exact definition. */
	readonly definition?: {
		readonly kind: 'activity' | 'workflow';
		readonly id: string;
		readonly version: string;
	};
	/** Only runs accepted before this UTC time, such as `2026-01-01T00:00:00.000Z`. */
	readonly before?: string;
}

/** What `cancelWhere` did. */
export interface CancelResultType {
	/** Runs that match the filter now. */
	readonly matched: number;
	/** Runs this call cancelled. */
	readonly cancelled: number;
	/** Runs that ended or began settling before this call reached them. */
	readonly late: number;
	/** Whether more runs match than this call's limit. */
	readonly more: boolean;
}

/** What a control needs from the store. */
export interface ControlHostType {
	readonly scope: StoreScopeType;
	transaction<Value>(work: (transaction: Tx) => Promise<Value>): Promise<Value>;
	reference(ref: ReferenceType): void;
	matches(run: RunType, ref: ReferenceType): void;
	cancel(ref: ReferenceType, by: AuditType, batch: string): Promise<'requested' | 'too_late'>;
}

/** Check an audit input, or throw `TypeError` for a blank actor or reason or a bad revision. */
export function audit(input: AuditType): AuditType {
	const { actor, reason, revision } = input ?? {};
	if (typeof actor !== 'string' || actor.trim() === '' || actor.length > 256) {
		throw new TypeError('actor must be 1 to 256 characters and not blank.');
	}
	if (typeof reason !== 'string' || reason.trim() === '' || reason.length > 2048) {
		throw new TypeError('reason must be 1 to 2048 characters and not blank.');
	}
	if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 0)) {
		throw new TypeError('revision must be a whole number of 0 or more.');
	}
	return { actor, reason, ...(revision === undefined ? {} : { revision }) };
}

function check(expected: number | undefined, found: number): void {
	if (expected !== undefined && expected !== found) throw new ExecutionError('control_conflict');
}

/** Save a scope policy; with `who`, check its revision and write an audit row. Returns the new revision. */
export async function configureScope(
	host: ControlHostType,
	scope: string,
	policy: ScopePolicyType,
	who?: AuditType,
): Promise<{ readonly revision: number }> {
	const row = scopeOf(policy), by = who === undefined ? undefined : audit(who), namespace = host.scope.namespace;
	return await host.transaction(async (transaction) => {
		const before = (await one(transaction, controls.scopeRevision(namespace, scope)))?.revision ?? 0;
		check(by?.revision, before);
		await exec(transaction, limits.configureScope(namespace, scope, row));
		const revision = (await one(transaction, controls.scopeRevision(namespace, scope)))!.revision;
		if (by !== undefined) {
			await exec(
				transaction,
				operations.change({ namespace, kind: 'scope', target: scope, action: 'configure', ...by, detail: row }),
			);
		}
		return { revision };
	});
}

/** Save a constraint key's limits; with `who`, check its revision and write an audit row. Returns the new revision. */
export async function configureConstraint(
	host: ControlHostType,
	key: string,
	policy: KeyPolicyType,
	who?: AuditType,
): Promise<{ readonly revision: number }> {
	if (typeof key !== 'string' || key.length === 0 || key.length > 256) {
		throw new RangeError('A constraint key has 1 to 256 characters.');
	}
	const row = limitsOf(policy), by = who === undefined ? undefined : audit(who), namespace = host.scope.namespace;
	return await host.transaction(async (transaction) => {
		const before = (await one(transaction, controls.keyRevision(namespace, key)))?.revision ?? 0;
		check(by?.revision, before);
		await exec(transaction, limits.configureKey(namespace, key, row));
		const revision = (await one(transaction, controls.keyRevision(namespace, key)))!.revision;
		if (by !== undefined) {
			await exec(
				transaction,
				operations.change({ namespace, kind: 'constraint', target: key, action: 'configure', ...by, detail: row }),
			);
		}
		return { revision };
	});
}

/** Stop new claims on a host's current generation. Its running claims keep their leases. */
export async function drainHost(host: ControlHostType, id: string, who: AuditType): Promise<{ generation: number }> {
	const by = audit(who), namespace = host.scope.namespace;
	return await host.transaction(async (transaction) => {
		const found = await one(transaction, controls.host(namespace, id));
		if (found === undefined) throw new ExecutionError('not_found');
		await exec(transaction, hosts.drain(namespace, { id, generation: found.generation }));
		await exec(
			transaction,
			operations.change({
				namespace,
				kind: 'host',
				target: id,
				action: 'drain',
				...by,
				detail: { generation: found.generation, wasDraining: found.draining },
			}),
		);
		return { generation: found.generation };
	});
}

/**
 * Accept a new run with the definition, input, policy, scope, priority and placement of a root run that ended. The old
 * run does not change; its audit names the new run.
 */
export async function rerun(host: ControlHostType, ref: ReferenceType, who: AuditType): Promise<ReferenceType> {
	host.reference(ref);
	const by = audit(who);
	return await host.transaction(async (transaction) => {
		const run = await readRun(host.scope, transaction, ref.id, true);
		host.matches(run, ref);
		check(by.revision, run.control.revision);
		if (!['completed', 'failed', 'cancelled'].includes(run.state) || run.parent !== null) {
			throw new ExecutionError(
				'control_closed',
				'Only a root run that completed, failed or was cancelled can run again.',
			);
		}
		const next = await acceptQueued(host.scope, transaction, {
			definition: { kind: run.kind, id: run.definition, version: run.version },
			input: run.input as never,
			policy: run.policy,
			scope: run.scope,
			key: `rerun:${crypto.randomUUID()}`,
			priority: run.priority,
			...(run.location === undefined ? {} : { location: run.location }),
		});
		await exec(
			transaction,
			cleanups.decide({
				namespace: host.scope.namespace,
				id: crypto.randomUUID(),
				run: run.id,
				epoch: run.epoch,
				actor: by.actor,
				reason: by.reason.slice(0, 1900) + ` (rerun ${next.id})`,
				action: 'rerun',
			}),
		);
		return next;
	});
}

/** Move one ready job of a run to another band, from 1 (first) to 5 (last). An operator can pass a top band. */
export async function promote(
	host: ControlHostType,
	ref: ReferenceType,
	job: string,
	band: 1 | 2 | 3 | 4 | 5,
	who: AuditType,
): Promise<{ readonly leaf: string }> {
	host.reference(ref);
	if (![1, 2, 3, 4, 5].includes(band)) throw new RangeError('band must be 1 to 5.');
	const by = audit(who), namespace = host.scope.namespace;
	return await host.transaction(async (transaction) => {
		const run = await readRun(host.scope, transaction, ref.id, true);
		host.matches(run, ref);
		check(by.revision, run.control.revision);
		const found = await one(transaction, controls.job(namespace, run.id, uuid(job)));
		if (found === undefined) throw new ExecutionError('not_found');
		if (found.state !== 'ready' || found.leaf === null) {
			throw new ExecutionError('control_closed', 'Only a ready job can move to another band.');
		}
		const leaf = `band:${band}/${found.leaf.slice(found.leaf.indexOf('/') + 1)}`;
		await exec(transaction, scopes.ensure(namespace, scopes.nodes(claim.queue(leaf))));
		await exec(transaction, controls.move(namespace, uuid(job), leaf));
		await exec(
			transaction,
			cleanups.decide({
				namespace,
				id: crypto.randomUUID(),
				run: run.id,
				epoch: run.epoch,
				actor: by.actor,
				reason: by.reason,
				action: `promote:${band}`,
			}),
		);
		return { leaf };
	});
}

/**
 * Cancel up to `limit` (1 to 1000) unfinished runs that match `filter`, oldest first, each in its own transaction. With
 * `dryRun`, only count them. Each cancellation records the operator and batch ID before committing. The final
 * summary can fail independently, so it cannot replace the individual records.
 */
export async function cancelWhere(
	host: ControlHostType,
	filter: CancelFilterType,
	options: AuditType & { readonly limit: number; readonly dryRun?: boolean },
): Promise<CancelResultType> {
	const by = audit(options), namespace = host.scope.namespace;
	if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 1000) {
		throw new RangeError('limit must be 1 to 1000.');
	}
	if (typeof filter?.scope !== 'string') throw new TypeError("filter.scope must be a scope prefix or ''.");
	const states = filter.states ?? controls.cancellable;
	if (states.length === 0 || states.some((state) => !controls.cancellable.includes(state))) {
		throw new RangeError(`states must be some of ${controls.cancellable.join(', ')}.`);
	}
	const selected: controls.FilterType = {
		scope: filter.scope,
		states,
		...(filter.definition === undefined ? {} : { definition: filter.definition }),
		...(filter.before === undefined ? {} : { before: temporal.Instant.from(filter.before) }),
	};
	const matched =
		(await host.transaction((transaction) => one(transaction, controls.counted(namespace, selected))))!.count;
	if (options.dryRun === true) return { matched, cancelled: 0, late: 0, more: matched > options.limit };
	const found = await host.transaction((transaction) =>
		rows(transaction, controls.matching(namespace, selected, options.limit))
	);
	const batch = crypto.randomUUID();
	let cancelled = 0, late = 0;
	for (const run of found) {
		const result = await host.cancel(referenceOf(host.scope, run), by, batch);
		if (result === 'requested') cancelled++;
		else late++;
	}
	await host.transaction((transaction) =>
		exec(
			transaction,
			operations.change({
				namespace,
				kind: 'runs',
				target: filter.scope,
				action: 'cancel',
				...by,
				detail: { batch, filter: { ...filter, states }, matched, cancelled, late },
			}),
		)
	);
	return { matched, cancelled, late, more: matched > found.length };
}
