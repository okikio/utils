/**
 * The workflow tables in `utils_workflow`, defined once with `@okikio/sql`.
 *
 * Each definition is the current revision. A database from an older revision gets the newer columns from
 * `addColumn` in the migration, so a column added after revision 1 must allow NULL or have a default. Application
 * domain tables never appear here.
 *
 * | Module | Tables |
 * | --- | --- |
 * | `hosts.ts` | `version`, `hosts`, `compute`, `capacity`, `allocations` |
 * | `runs.ts` | `runs`, `audit`, `events`, `run_events` |
 * | `jobs.ts` | `jobs`, `attempts`, `receipts`, `progress` |
 * | `history.ts` | `instructions`, `cleanups` |
 * | `scopes.ts` | `nodes`, `scopes`, `constraints` |
 * | `operations.ts` | `dispatches`, `changes` |
 *
 * @module
 */
import { allocations, capacity, compute, hosts, version } from './hosts.ts';
import { cleanups, instructions } from './history.ts';
import { attempts, jobs, progress, receipts } from './jobs.ts';
import { audit, events, runEvents, runs } from './runs.ts';
import { constraints, nodes, scopes } from './scopes.ts';
import { changes, dispatches } from './operations.ts';

export * from './space.ts';
export * from './hosts.ts';
export * from './runs.ts';
export * from './jobs.ts';
export * from './history.ts';
export * from './scopes.ts';
export * from './operations.ts';

/** Every table, in the order the migration creates them. */
export const tables = [
	version,
	hosts,
	runs,
	jobs,
	attempts,
	instructions,
	cleanups,
	receipts,
	audit,
	events,
	progress,
	runEvents,
	compute,
	nodes,
	scopes,
	constraints,
	capacity,
	allocations,
	dispatches,
	changes,
] as const;
