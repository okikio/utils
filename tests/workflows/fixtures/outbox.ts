/** Test sink tables. Only the inbox has a unique key so duplicate business writes stay visible. @module */
import type { Sql } from 'postgres';
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { executor } from '@okikio/sql/postgres/postgresjs';

/** Create both tables with the same PostgreSQL client the outbox uses. */
export async function prepare(database: Sql): Promise<void> {
	const space = sql.schema('public');
	const rows = space.table('outbox_fixture', {
		namespace: sql.column(types.text()).nullable(),
		value: sql.column(types.text()).nullable(),
	});
	const inbox = space.table('outbox_inbox', {
		namespace: sql.column(types.text()),
		id: sql.column(types.text()),
		key: sql.column(types.text()),
	}, (columns) => ({ primaryKey: [columns.namespace, columns.id, columns.key] }));
	const connection = executor(database);
	await sql.execute(connection, sql.createTable(rows));
	await sql.execute(connection, sql.createTable(inbox));
}

type PartitionType = AsyncDisposable & { readonly namespace: string };

/**
 * Delete only this scenario's business, inbox and outbox rows on scope exit.
 * Lexical disposal finishes before the case returns, including on assertion failure;
 * it does not depend on runtime support for TestContext.after().
 */
export function partition(database: Sql): PartitionType {
	const namespace = crypto.randomUUID();
	return {
		namespace,
		/** Remove dependent data before its admission policy, retaining transaction atomicity. */
		async [Symbol.asyncDispose]() {
			await database.begin(async (transaction) => {
				await transaction`delete from outbox_fixture where namespace=${namespace}`;
				await transaction`delete from outbox_inbox where namespace=${namespace}`;
				await transaction`delete from utils_outbox.messages where namespace=${namespace}`;
				await transaction`delete from utils_outbox.policies where namespace=${namespace}`;
			});
		},
	};
}
