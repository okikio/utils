/** Fence actor writes when a tenant scope is reassigned to another shard. @module */
import * as schema from '@okikio/schema';
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { toDatabase } from '@okikio/sql/postgres/postgresjs';
import { NameSchema } from '@okikio/workflow/actors/store';
import type { Options } from './mod.ts';
import type { Ticket } from '@okikio/workflow/actors/store';
import { status, timeout } from './statements.ts';

/** The authority configured on a store for one scope and one routing revision. */
export interface Route {
	/** Actor scope this database can serve at the given revision. */
	readonly scope: string;
	/** Increases every time the operator changes this scope's authority. */
	readonly revision: number;
}

/** Refresh the route and reconcile the same ticket or admission key before retrying. */
export class StaleRouteError extends Error {
	/** Scope to resolve again before retrying the same command or receipt lookup. */
	readonly scope: string;

	/** Report the scope whose route this store could not authorize. */
	constructor(scope: string) {
		super('The PostgreSQL actor store does not hold the current route for this scope.');
		this.name = 'StaleRouteError';
		this.scope = scope;
	}
}

const Revision = schema.number({ integer: true, minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const Timeout = schema.number({ integer: true, minimum: 1, maximum: 60_000 });
const routes = sql.schema('utils_actors').table('routes', {
	scope: sql.column(types.text()),
	revision: sql.column(types.long),
	active: sql.column(types.boolean),
}, (c) => ({ primaryKey: [c.scope], checks: [c.revision.gt(0)] }));
const c = routes.c;
const hash = sql.declare('hashtextextended', [types.text(), types.bigint], types.bigint);
const exclusive = sql.declare('pg_advisory_xact_lock', [types.bigint], types.empty);
const shared = sql.declare('pg_advisory_xact_lock_shared', [types.bigint], types.empty);

/** Detect the route table during upgrades from an existing actor schema. */
export const installed = sql.select({ present: sql.fn.tableExists('utils_actors', 'routes') });
/** Create the route table while holding the actor migration lock. */
export const install = sql.createTable(routes);

function current(tx: sql.Executor, scope: string) {
	return sql.one(tx, sql.select({ revision: c.revision, active: c.active }).from(routes).where(c.scope.eq(scope)));
}

/** Capture a route and require its revision to be positive before opening a store. */
export function validate(route: Route): Route {
	const revision = Revision.parse(route.revision);
	if (revision === 0) throw new RangeError('A store route revision must be positive.');
	return { scope: NameSchema.parse(route.scope), revision };
}

/**
 * Read a routed ticket in one snapshot. A route change before this statement starts
 * leaves no route row. A matching route without a receipt still returns a row with
 * null receipt fields. No new write authority is granted.
 */
export async function receipt(tx: sql.Executor, ticket: Ticket, route: Route) {
	if (route.scope !== ticket.address.scope) throw new StaleRouteError(ticket.address.scope);
	const recorded = sql.cte('receipt', status(ticket));
	const r = recorded.c;
	const row = await sql.one(
		tx,
		sql.select({
			status: r.status.cast(types.nullable(r.status.type)),
			reply: r.reply,
			expired: r.expired.cast(types.nullable(r.expired.type)),
			skipped: r.skipped.cast(types.nullable(r.skipped.type)),
		})
			.with(recorded).from(routes).leftJoin(recorded, c.scope.eq(route.scope))
			.where(c.scope.eq(route.scope), c.revision.eq(route.revision), c.active),
	);
	if (row === undefined) throw new StaleRouteError(ticket.address.scope);
	return row.status === null ? undefined : { ...row, status: row.status };
}

/** Hold route authority until the transaction has finished publishing actor changes. */
export async function guard(tx: sql.Executor, scope: string, route?: Route): Promise<void> {
	if (route && route.scope !== scope) throw new StaleRouteError(scope);
	await sql.one(tx, sql.select({ locked: shared(hash(scope, 776161008n)) }));
	// Read Committed takes a fresh snapshot here, including a route created while we waited.
	const row = await current(tx, scope);
	if (route ? !row?.active || row.revision !== route.revision : row !== undefined) {
		throw new StaleRouteError(scope);
	}
}

/**
 * Change authority on this database only. Pass previous: 0 to create its first route.
 * Revoke the source before enabling a destination. Coordinate copying actor rows and
 * draining the outbox separately. Keep the inactive row so old stores stay fenced.
 *
 * @example Revoke revision 3 on the source and leave a fence at revision 4
 * ```ts
 * await changeRoute({ database: source }, { scope: 'shop', previous: 3, revision: 4, active: false });
 * ```
 */
export async function changeRoute(
	options: Pick<Options, 'database' | 'statementTimeoutMs'>,
	change: Route & { readonly previous: number; readonly active: boolean },
): Promise<void> {
	const { scope, revision } = validate(change);
	const previous = Revision.parse(change.previous);
	const active = schema.boolean().parse(change.active);
	if (revision <= previous) throw new RangeError('A route change must increase the revision.');
	await toDatabase(options.database).begin(async (tx) => {
		await sql.one(tx, timeout(Timeout.parse(options.statementTimeoutMs ?? 5000)));
		await sql.one(tx, sql.select({ locked: exclusive(hash(scope, 776161008n)) }));
		const row = await current(tx, scope);
		if ((row?.revision ?? 0) !== previous) throw new StaleRouteError(scope);
		if (row) await sql.execute(tx, sql.update(routes, { revision, active }).where(c.scope.eq(scope)));
		else await sql.execute(tx, sql.insert(routes, { scope, revision, active }));
	}, { isolation: 'read committed' });
}
