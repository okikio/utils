/**
 * The SQLite connection that the queue borrows, and how the queue waits for a lock.
 *
 * The shape is the prepared-statement contract that `node:sqlite`, `bun:sqlite`, `better-sqlite3` and
 * `@okikio/opfs/driver/sqlite` already share. So the queue depends on none of them.
 *
 * @module
 */
import { delay } from '@okikio/context';

/** Values that the queue binds. JSON travels as text. */
export type Parameter = string | number | null;

/** One prepared statement with positional parameters. Each method may return its value or a promise of it. */
export interface Statement {
	/** Run the statement and return its rows as objects. SQLite integers must come back as numbers. */
	all(...parameters: Parameter[]): unknown[] | PromiseLike<unknown[]>;
	/** Run a statement that returns no rows. The queue does not read the result. */
	run(...parameters: Parameter[]): unknown;
}

/**
 * A connected SQLite database. The application opens and closes it. The queue sends one complete statement for each
 * change and never sends `BEGIN`, so a host without transactions can also serve it.
 */
export interface Database {
	/** Compile one statement. */
	prepare(sql: string): Statement;
}

/** Longest pause between two tries for a lock, in milliseconds. */
const maximumPause = 100;

/** SQLite's result code for "another connection holds the lock". Extended codes keep it in the low byte. */
const busyCode = 5;

/**
 * Whether another connection's lock caused this error. Each driver puts SQLite's code in a different field. Some give
 * no code, so the last check reads SQLite's fixed text. A locked table has another text and another cause.
 */
function busy(error: unknown): boolean {
	if (!(error instanceof Error)) return false;
	const { errcode, errno, resultCode, code } = error as Error & Record<string, unknown>;
	for (const value of [errcode, errno, resultCode]) {
		if (typeof value === 'number') return (value & 0xff) === busyCode;
	}
	if (typeof code === 'string' && code.startsWith('SQLITE_BUSY')) return true;
	return error.message.includes('database is locked');
}

/**
 * Run one statement, and run it again while another connection holds the lock. A busy statement changed nothing, so a
 * second run is safe. No other error runs again, because a remote host can lose the answer of a statement that did run.
 * The pause does not block the thread, and it ends when `signal` aborts. It uses real time, because a test clock does
 * not move another process's lock.
 */
export async function settle<Value>(
	signal: AbortSignal | undefined,
	statement: () => Value | PromiseLike<Value>,
): Promise<Value> {
	for (let pause = 5;; pause = Math.min(pause * 2, maximumPause)) {
		signal?.throwIfAborted();
		try {
			return await statement();
		} catch (error) {
			if (!busy(error)) throw error;
		}
		await delay(pause, signal);
	}
}
