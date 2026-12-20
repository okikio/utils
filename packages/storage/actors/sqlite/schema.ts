/** The actor state, work queue, and repair audit share one SQLite database. @module */

/** Refuse an unfamiliar schema revision before executing a mutation. */
export const revision = 1;

/** Limit the pending queue while reserving one place for a due scheduled command. */
export const maximumPending = 256;

/** Retain admission identities after reply compaction. */
export const maximumRetained = 4096;

/** Install atomically. A partially created or unfamiliar schema causes the transaction to roll back. */
export const install = `
CREATE TABLE utils_actor_version (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL
) STRICT;
CREATE TABLE utils_actor_states (
  scope TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  version TEXT NOT NULL,
  state TEXT NOT NULL,
  head INTEGER NOT NULL DEFAULT 1,
  next INTEGER NOT NULL DEFAULT 1,
  generation INTEGER NOT NULL DEFAULT 0 CHECK (generation BETWEEN 0 AND 9007199254740991),
  ready INTEGER,
  blocked INTEGER NOT NULL DEFAULT 0 CHECK (blocked IN (0, 1)),
  due INTEGER,
  scheduled TEXT,
  schedule_sequence INTEGER,
  PRIMARY KEY (scope, kind, id),
  CHECK (head >= 1 AND head <= next AND next <= ${maximumRetained + 1}),
  CHECK ((ready IS NOT NULL) = (head < next AND blocked = 0)),
  CHECK ((due IS NULL) = (scheduled IS NULL) AND (due IS NULL) = (schedule_sequence IS NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX utils_actor_ready ON utils_actor_states (scope, kind, version, ready, id) WHERE ready IS NOT NULL;
CREATE INDEX utils_actor_due ON utils_actor_states (scope, kind, version, due, id) WHERE due IS NOT NULL AND blocked = 0;
CREATE TABLE utils_actor_work (
  scope TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence BETWEEN 1 AND ${maximumRetained}),
  key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'blocked', 'committed', 'expired', 'skipped')),
  reply TEXT,
  PRIMARY KEY (scope, kind, id, sequence),
  UNIQUE (scope, kind, id, key),
  FOREIGN KEY (scope, kind, id) REFERENCES utils_actor_states (scope, kind, id),
  CHECK ((reply IS NOT NULL) = (status = 'committed'))
) STRICT, WITHOUT ROWID;
CREATE TABLE utils_actor_repairs (
  scope TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  generation INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('retry', 'skip')),
  operator TEXT NOT NULL,
  reason TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (scope, kind, id, sequence, generation),
  FOREIGN KEY (scope, kind, id, sequence) REFERENCES utils_actor_work (scope, kind, id, sequence)
) STRICT, WITHOUT ROWID;
INSERT INTO utils_actor_version VALUES (1, ${revision});
`;
