/** Read the installed schema revision and apply the workflow store migrations. @module */
import { ExecutionError } from '@okikio/workflow';
import * as sql from '@okikio/sql/postgres';
import { toDatabase } from '@okikio/sql/postgres/postgresjs';
import { escapeScope, isScope, ScopeError } from '@okikio/scheduler/fair';
import * as tables from './schema/mod.ts';
import { claim, scopes } from './statements/mod.ts';
import { readOnly, type Source } from './connection.ts';

/** Read-only migration evidence. It can become stale before migrate() obtains its lock. */
export interface MigrationStatusType {
	/** Saved revision, or undefined before installation. */
	readonly current: number | undefined;
	/** Exact revision supported by this library. */
	readonly target: number;
	/** Compatibility of the saved revision; incompatible revisions never become an implicit downgrade. */
	readonly state: 'uninstalled' | 'current' | 'upgrade' | 'incompatible';
	/** Whether an unexpired, non-draining host currently prevents an upgrade. */
	readonly activeWorkers: boolean;
}

/**
 * Read version and draining evidence in one read-only repeatable-read transaction. This takes no migration
 * advisory lock and applies no DDL. Concurrent schema changes can invalidate this observation; migrate()
 * always repeats its checks after obtaining the authoritative migration lock.
 */
export async function migrationStatus(options: { readonly database: Source }): Promise<MigrationStatusType> {
	return await readOnly(options.database, async (transaction) => {
		const present = (await sql.one(transaction, tables.present))!;
		let current: number | undefined;
		if (present.version) {
			current = (await sql.one(transaction, tables.stored))?.version;
			if (current === undefined || current < 1) {
				return Object.freeze({
					current,
					target: tables.revision,
					state: 'incompatible' as const,
					activeWorkers: false,
				});
			}
		}
		const active = present.hosts ? await sql.rows(transaction, tables.activeHost) : [];
		let state: MigrationStatusType['state'];
		if (current === undefined) state = 'uninstalled';
		else if (current === tables.revision) state = 'current';
		else state = current < tables.revision ? 'upgrade' : 'incompatible';
		return Object.freeze({
			current,
			target: tables.revision,
			state,
			activeWorkers: active.length > 0,
		});
	});
}

/** An explicit forward-only maintenance plan; applying it remains a separate migrate() call. */
export interface MigrationPlanType {
	/** Snapshot evidence used to explain the plan. */
	readonly status: MigrationStatusType;
	/** Whether maintenance may currently proceed; current schemas need no draining or DDL. */
	readonly ready: boolean;
	/** Bounded authored transitions, not arbitrary caller-supplied SQL. */
	readonly steps: readonly Readonly<{ from: number | undefined; to: number; action: 'install' | 'upgrade' }>[];
}

/** Inspect installation/upgrade requirements without changing schema or draining hosts. */
export async function planMigrations(options: { readonly database: Source }): Promise<MigrationPlanType> {
	const status = await migrationStatus(options);
	const needsMigration = status.state === 'uninstalled' || status.state === 'upgrade';
	const steps = needsMigration
		? [
			Object.freeze({
				from: status.current,
				to: status.target,
				action: status.state === 'uninstalled' ? 'install' as const : 'upgrade' as const,
			}),
		]
		: [];
	return Object.freeze({
		status,
		ready: status.state === 'current' || (status.state !== 'incompatible' && !status.activeWorkers),
		steps: Object.freeze(steps),
	});
}

/** Explicit maintenance. Current revisions run no DDL; an upgrade requires drained workers. */
export async function migrate(options: { readonly database: Source }): Promise<void> {
	await toDatabase(options.database).begin(async (transaction) => {
		await sql.execute(transaction, tables.migrationLock);
		const present = (await sql.one(transaction, tables.present))!;
		if (present.version) {
			const current = (await sql.one(transaction, tables.stored))?.version;
			if (current === undefined || current < 1 || current > tables.revision) throw new ExecutionError('schema_version');
			if (current === tables.revision) return;
		}
		if (present.hosts && (await sql.rows(transaction, tables.activeHost)).length) {
			throw new ExecutionError('migration_workers_active', 'Drain workers before upgrading the execution schema.');
		}
		// Registration shares the migration lock. Old workers and unrelated database readers still need operational draining.
		await sql.execute(transaction, tables.lockTimeout);
		for (const statement of tables.prepare) await sql.execute(transaction, statement);
		// The leaf backfill in `install` reads run scopes, so they are escaped first.
		if (present.version) await escapeScopes(transaction);
		for (const statement of tables.install) await sql.execute(transaction, statement);
		await saveNodes(transaction);
		if ((await sql.one(transaction, tables.stored))?.version !== tables.revision) {
			throw new ExecutionError('schema_version');
		}
	});
}

/** Rows read per page by the scope steps of an upgrade. */
const page = 500;

/**
 * Make every stored run scope a valid scope path before revision 4 reads it as one.
 *
 * Most scopes are already valid: a value with no `/` is a one-segment path. A value that breaks a rule, such as `a//b`,
 * becomes one segment with `%`, `/`, control characters and edge spaces percent-encoded (`a%2F%2Fb`), as
 * `escapeScope()` defines. The migration stops, and changes nothing, when a value has no valid form (`.`, `..`, or a
 * segment still over 64 characters) or when the escaped value is already the scope of a run with the same dedupe key.
 */
async function escapeScopes(transaction: sql.Executor): Promise<void> {
	let after = '';
	const renamed: [string, string][] = [];
	for (;;) {
		const found = await sql.rows(transaction, scopes.values(after, page));
		for (const { scope } of found) {
			if (isScope(scope)) continue;
			try {
				renamed.push([scope, escapeScope(scope).join('/')]);
			} catch (error) {
				if (!(error instanceof ScopeError)) throw error;
				throw new ExecutionError(
					'scope_invalid',
					`Stored scope ${
						JSON.stringify(scope.slice(0, 80))
					} has no valid scope path (${error.reason}). Rename it, then migrate again.`,
				);
			}
		}
		if (found.length < page) break;
		after = found.at(-1)!.scope;
	}
	for (const [from, to] of renamed) {
		try {
			await sql.execute(transaction, scopes.rename(from, to));
		} catch (error) {
			if ((error as { code?: unknown }).code !== '23505') throw error;
			throw new ExecutionError(
				'scope_conflict',
				`Stored scope ${JSON.stringify(from.slice(0, 80))} escapes to ${
					JSON.stringify(to.slice(0, 80))
				}, which a run with the same key already uses. Rename one of them, then migrate again.`,
			);
		}
	}
}

/** Save the tree nodes of every leaf that still has a job that can run, so a fair claim finds each node it walks. */
async function saveNodes(transaction: sql.Executor): Promise<void> {
	let after = { namespace: '', leaf: '' };
	for (;;) {
		const found = await sql.rows(transaction, scopes.leaves(after, page));
		const byNamespace = new Map<string, Map<string, scopes.NodeType>>();
		for (const { namespace, leaf } of found) {
			const list = byNamespace.get(namespace) ?? new Map<string, scopes.NodeType>();
			for (const node of scopes.nodes(claim.queue(leaf!))) list.set(node.path, node);
			byNamespace.set(namespace, list);
		}
		for (const [namespace, list] of byNamespace) {
			await sql.execute(transaction, scopes.ensure(namespace, [...list.values()]));
		}
		if (found.length < page) break;
		const last = found.at(-1)!;
		after = { namespace: last.namespace, leaf: last.leaf! };
	}
}
