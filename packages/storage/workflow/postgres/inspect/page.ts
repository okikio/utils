/**
 * Shared parts of the inspector: cursors bound to one view, the canonical run reference, the run row and one
 * read-only snapshot per call.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import type { Executor } from '@okikio/sql/postgres';
import type { Temporal } from '@okikio/duration/temporal';
import * as schema from '@okikio/schema';
import { ExecutionError, ReferenceSchema } from '@okikio/workflow/execution';
import type { ReferenceType } from '@okikio/workflow/execution';
import { readOnly, type Source } from '../connection.ts';
import { inspect as statements } from '../statements/mod.ts';
import { date, object, storedText } from '../stored.ts';
import { InspectedRunSchema, type InspectedRunType } from '../inspection.ts';

/** What every group of inspector methods reads from. */
export interface ContextType {
	readonly database: Source;
	readonly namespace: string;
}

/** Cursor bindings prevent accidental cross-view or cross-tenant reuse; they are not authentication tokens. */
export function cursor(
	operation: string,
	binding: string,
	after: string | undefined,
	length: number,
): readonly string[] | undefined {
	if (after === undefined) return undefined;
	try {
		const data = object(JSON.parse(after), ['version', 'operation', 'binding', 'position']);
		if (
			data.version !== 1 || data.operation !== operation || data.binding !== binding || !Array.isArray(data.position) ||
			data.position.length !== length
		) schema.reject('Cursor binding differs.');
		return data.position.map(storedText);
	} catch {
		throw new ExecutionError('inspection_cursor');
	}
}
/** A cursor remains usable after a process restart; only the supplied database owns its position. */
export function next(operation: string, binding: string, position: readonly string[]): string {
	return JSON.stringify({ version: 1, operation, binding, position });
}
/** Canonical reference binding includes the whole definition, not only the UUID. */
export function reference(namespace: string, input: ReferenceType): { ref: ReferenceType; binding: string } {
	const ref = ReferenceSchema.parse(input);
	if (ref.namespace !== namespace) throw new ExecutionError('inspection_reference');
	ref.id = ref.id.toLowerCase();
	return {
		ref,
		binding: JSON.stringify([
			ref.namespace,
			ref.id,
			ref.scope,
			ref.definition.kind,
			ref.definition.id,
			ref.definition.version,
		]),
	};
}
/** SQL rows are untrusted driver data; the published schema validates their serialized projection. */
export function run(
	row: sql.RowOfShape<ReturnType<typeof statements.owner> extends sql.Select<infer S> ? S : never>,
): InspectedRunType {
	return InspectedRunSchema.parse({
		ref: {
			id: row.id,
			namespace: row.namespace,
			scope: row.scope,
			definition: { kind: row.kind, id: row.definition, version: row.version },
		},
		state: row.state,
		control: { paused: row.paused, revision: row.control_revision },
		epoch: row.epoch,
		generation: row.generation,
		family: row.family,
		parent: row.parent,
		chain: { root: row.chain_root, index: row.chain_index, continuedTo: row.continued_to },
		createdAt: date(row.created),
		updatedAt: date(row.updated_at),
		finishedAt: date(row.finished_at),
		leaseUntil: date(row.expires),
		host: row.host,
		hostGeneration: row.host_generation,
		outcomeType: row.outcome_type,
		hasReason: row.has_reason,
		policy: { id: row.policy_id, version: row.policy_version },
	});
}
/** Verify the entire saved identity in the same transaction as every run-specific read. */
export async function owner(transaction: Executor, ref: ReferenceType): Promise<InspectedRunType> {
	const rows = await sql.rows(transaction, statements.owner(ref.namespace, ref));
	if (rows.length !== 1) throw new ExecutionError('inspection_reference');
	return run(rows[0]!);
}
/** Use database time for ages and one MVCC snapshot for all counts and rows returned by a method. */
export async function snapshot<Value>(
	database: Source,
	read: (transaction: Executor, observedAt: string, at: Temporal.Instant) => Promise<Value>,
): Promise<Value> {
	return await readOnly(database, async (transaction) => {
		await sql.execute(transaction, statements.timeout);
		const at = (await sql.one(transaction, statements.observed))!.at;
		return await read(transaction, date(at)!, at);
	});
}
