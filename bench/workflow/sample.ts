/** Remove and verify one disposable workflow benchmark namespace. @module */
import { strictEqual } from 'node:assert/strict';
import type { Sql } from 'postgres';

/**
 * Remove children before parents. A comparison base can predate capacity and fair scheduling.
 * Check every namespace table after deletion so a new table cannot silently retain benchmark data.
 */
export async function removeSample(database: Sql, namespace: string): Promise<void> {
	if (!/^(?:utils-bench-claim|bench-fair)-[0-9a-f-]{36}$/u.test(namespace)) {
		throw new Error('Expected a disposable claim or fairness namespace.');
	}
	await database.begin(async (transaction) => {
		const tables = await transaction<{ table_name: string }[]>`
			select table_name from information_schema.columns
			where table_schema = 'utils_workflow' and column_name = 'namespace'
		`;
		const names = new Set(tables.map((row) => row.table_name));
		if (!names.has('runs')) throw new Error('Cannot verify the workflow namespace.');
		for (
			const table of [
				'attempts',
				'receipts',
				'progress',
				'jobs',
				'instructions',
				'cleanups',
				'audit',
				'events',
				'run_events',
				'runs',
				'capacity',
				'hosts',
				'compute',
				'nodes',
				'scopes',
				'constraints',
				'dispatches',
				'changes',
			]
		) {
			if (names.has(table)) {
				await transaction`delete from utils_workflow.${transaction(table)} where namespace = ${namespace}`;
			}
		}
		for (const table of names) {
			const rows = await transaction`select 1 from utils_workflow.${
				transaction(table)
			} where namespace = ${namespace} limit 1`;
			strictEqual(rows.length, 0, `Sample rows remain in ${table}.`);
		}
	});
}
