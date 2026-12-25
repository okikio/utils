/**
 * The queue tables for SQLite. `migrate()` in `mod.ts` creates them.
 *
 * SQLite has no schemas, so each name starts with `utils_queue_`. Times are whole milliseconds since 1970. The state
 * and the claim are in the same row, so one statement can check and change both.
 *
 * @module
 */

/** The revision this module installs. A database with another revision is refused. */
export const revision = 1;

/** Create the version row. It runs first, so another revision is found before any other table is created. */
export const version = [
	`CREATE TABLE IF NOT EXISTS utils_queue_version (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL
) STRICT`,
	`INSERT OR IGNORE INTO utils_queue_version VALUES (1, ${revision})`,
] as const;

/**
 * Create the other tables and indexes. Each statement is safe to run again. So a setup that stopped halfway, or two
 * processes that start together, need no transaction.
 */
export const install = [
	`CREATE TABLE IF NOT EXISTS utils_queue_policies (
  namespace TEXT PRIMARY KEY,
  contract TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  retained INTEGER NOT NULL CHECK (retained > 0),
  ttl INTEGER NOT NULL CHECK (ttl > 0)
) STRICT, WITHOUT ROWID`,
	`CREATE TABLE IF NOT EXISTS utils_queue_items (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  namespace TEXT NOT NULL REFERENCES utils_queue_policies (namespace),
  id TEXT NOT NULL,
  key TEXT,
  input TEXT NOT NULL,
  redriven_from TEXT,
  priority INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued', 'claimed', 'completed', 'failed', 'cancelled')),
  available INTEGER NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  claim TEXT,
  owner TEXT,
  claimed INTEGER,
  expires INTEGER,
  output TEXT,
  failure TEXT,
  cancellation TEXT,
  finished INTEGER,
  UNIQUE (namespace, id),
  UNIQUE (namespace, key),
  CHECK ((state = 'claimed') = (claim IS NOT NULL AND owner IS NOT NULL AND claimed IS NOT NULL AND expires IS NOT NULL)),
  CHECK ((state IN ('completed', 'failed', 'cancelled')) = (finished IS NOT NULL))
) STRICT`,
	`CREATE INDEX IF NOT EXISTS utils_queue_active ON utils_queue_items (namespace, priority DESC, sequence)
  WHERE state IN ('queued', 'claimed')`,
	`CREATE INDEX IF NOT EXISTS utils_queue_terminal ON utils_queue_items (namespace, finished, sequence) WHERE finished IS NOT NULL`,
	`CREATE INDEX IF NOT EXISTS utils_queue_inspection ON utils_queue_items (namespace, sequence)`,
] as const;
