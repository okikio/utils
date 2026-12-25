import type * as sql from '@okikio/sql/postgres';
import type { Database } from '@okikio/sql/postgres';
import type { Pool } from '@okikio/sql/postgres/postgresjs';
import type { Contract } from '@okikio/schema/codec';
import type { QueueOptions } from './options.ts';
import * as tables from './schema.ts';

/** One saved item, decoded with the column types. */
type Row = sql.RowOf<typeof tables.items.columns>;

/** One persistent queue's authored payloads and shared admission policy. */
export interface Options<Input extends Contract, Output extends Contract> extends QueueOptions<Input, Output> {
	/** Borrowed Postgres.js pool or database port. The application opens and closes it. */
	readonly database: Pool | Database;
}

/** Whether an item has ended. */
function terminal(row: Row): boolean {
	return (tables.terminal as readonly string[]).includes(row.state);
}
export { count, integer, PolicyConflictError, readFailure, text } from './options.ts';
export { type Row, terminal };
