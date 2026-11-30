/** Read the installed schema revision and apply the workflow store migrations. @module */
import { ExecutionError } from '@okikio/workflow';
import * as sql from '@okikio/sql/postgres';
import { toDatabase } from '@okikio/sql/postgres/postgresjs';
import * as tables from './schema/mod.ts';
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
	return await readOnly(options.database, async (tx) => {
		const present = (await sql.one(tx, tables.present))!;
		let current: number | undefined;
		if (present.version) {
			current = (await sql.one(tx, tables.stored))?.version;
			if (current === undefined || current < 1) {
				return Object.freeze({
					current,
					target: tables.revision,
					state: 'incompatible' as const,
					activeWorkers: false,
				});
			}
		}
		const active = present.hosts ? await sql.rows(tx, tables.activeHost) : [];
		return Object.freeze({
			current,
			target: tables.revision,
			state: current === undefined
				? 'uninstalled' as const
				: current === tables.revision
				? 'current' as const
				: current < tables.revision
				? 'upgrade' as const
				: 'incompatible' as const,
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
	const steps = status.state === 'uninstalled' || status.state === 'upgrade'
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
	await toDatabase(options.database).begin(async (tx) => {
		await sql.execute(tx, tables.migrationLock);
		const present = (await sql.one(tx, tables.present))!;
		if (present.version) {
			const current = (await sql.one(tx, tables.stored))?.version;
			if (current === undefined || current < 1 || current > tables.revision) throw new ExecutionError('schema_version');
			if (current === tables.revision) return;
		}
		if (present.hosts && (await sql.rows(tx, tables.activeHost)).length) {
			throw new ExecutionError('migration_workers_active', 'Drain workers before upgrading the execution schema.');
		}
		// Registration shares the migration lock. Old workers and unrelated database readers still need operational draining.
		await sql.execute(tx, tables.lockTimeout);
		for (const statement of [...tables.prepare, ...tables.install]) await sql.execute(tx, statement);
		if ((await sql.one(tx, tables.stored))?.version !== tables.revision) throw new ExecutionError('schema_version');
	});
}
