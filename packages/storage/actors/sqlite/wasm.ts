/** Adapt an application-owned SQLite Wasm connection to the actor store. @module */
import type { Database, Parameter } from './mod.ts';

/** The SQLite Wasm OO1 operations used by the store. The caller chooses and opens the filesystem. */
export interface WasmDatabase {
	/** Run static SQL, or bind values to one mutation. */
	exec(sql: string, options?: { bind: readonly Parameter[] }): unknown;
	/** Return the first row with column names as keys. */
	selectObject(sql: string, bind?: readonly Parameter[]): unknown;
	/** Return result rows in the query's order. */
	selectObjects(sql: string, bind?: readonly Parameter[]): unknown[];
	/** Report the most recent mutation's count. */
	changes(): number | bigint;
}

/**
 * Borrow an already-open SQLite Wasm connection. Run this in the Worker that owns
 * the connection, and close it when the Worker shuts down. The same wrapper
 * works with a memory database or a database opened on an OPFS VFS.
 *
 * @example Use a browser Worker's OPFS connection
 * ```ts
 * import initSQLite from '@sqlite.org/sqlite-wasm';
 * import * as sqlite from '@okikio/storage/actors/sqlite';
 *
 * const engine = await initSQLite();
 * const Opfs = engine.oo1.OpfsDb;
 * if (!Opfs) throw new Error('SQLite cannot open this origin’s private filesystem.');
 * const connection = new Opfs('/actors.sqlite', 'c');
 * const database = sqlite.fromWasm(connection);
 * sqlite.migrate({ database });
 * const store = sqlite.open({ database });
 * // Use store with the actor worker. Close connection after the worker stops.
 * ```
 */
export function fromWasm(connection: WasmDatabase): Database {
	return {
		exec: (sql) => connection.exec(sql),
		prepare(sql) {
			return {
				get: (...bind) => connection.selectObject(sql, bind.length ? bind : undefined),
				all: (...bind) => connection.selectObjects(sql, bind.length ? bind : undefined),
				run(...bind) {
					connection.exec(sql, bind.length ? { bind } : undefined);
					return { changes: connection.changes() };
				},
			};
		},
	};
}
