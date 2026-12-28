/**
 * The schema name and the state lists that the workflow tables share. Every table module builds on {@link space}.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { fn } from '@okikio/sql/postgres';

/** The schema that holds every table, function and trigger. */
export const name = 'utils_workflow';

/** The schema handle each table is defined in. */
export const space: ReturnType<typeof sql.schema> = sql.schema(name);

/** Run states. `continued` ends a run that handed its work to a successor in the same chain. */
export const runStates = [
	'ready',
	'advancing',
	'waiting',
	'settling',
	'blocked',
	'completed',
	'failed',
	'cancelled',
	'continued',
] as const;

/** Run states that end a run. A family is retained until every member reaches one. */
export const terminal = ['completed', 'failed', 'cancelled', 'continued'] as const;

/** Job states. */
export const jobStates = ['ready', 'claimed', 'completed', 'failed', 'blocked'] as const;

/** Job states that can still run, so a job in one of them needs a fairness leaf. */
export const pending = ['ready', 'claimed', 'blocked'] as const;

/**
 * Work classes of a job. `continue` is work of a run that already started, and `start` is the first work of a new run.
 * A fair claim takes `continue` first inside one leaf.
 */
export const classes = ['start', 'continue'] as const;

/** Kinds of history entries. `baseline` is the one entry for a run accepted by a revision without history. */
export const eventKinds = ['baseline', 'run', 'job', 'operator'] as const;

/** The database clock, used as a column default. */
export const clock: ReturnType<typeof fn.clockTimestamp> = fn.clockTimestamp();
