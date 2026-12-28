/** Share the table definition between setup, the reader and inspection. @module */
import type { Sql } from 'postgres';
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';

/** Resolve the first available schema on the caller's search path once per command. */
export async function pages(database: Sql) {
	const [row] = await database<{ name: string | null }[]>`select current_schema() as name`;
	if (!row?.name) throw new Error('Choose an application schema on the PostgreSQL search path.');
	return sql.schema(row.name).table('crawl_pages', {
		namespace: sql.column(types.text()),
		run: sql.column(types.uuid),
		page: sql.column(types.text()),
		title: sql.column(types.text()),
	}, (columns) => ({ primaryKey: [columns.namespace, columns.run, columns.page] }));
}
