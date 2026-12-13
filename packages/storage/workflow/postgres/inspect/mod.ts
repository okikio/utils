/**
 * Inspect saved execution metadata through a borrowed pool. Reads never claim, renew, recover, or migrate work.
 *
 * The methods are grouped by what they read:
 *
 * | Module | Methods |
 * | --- | --- |
 * | `runs.ts` | `inspect`, `attempts`, `waits`, `progress`, `history` |
 * | `queue.ts` | `queue`, `hosts` |
 * | `fair.ts` | `scopes`, `constraints`, `capacity`, `dispatches` |
 * | `explain.ts` | `explain` |
 *
 * @module
 */
import type { ReferenceType } from '@okikio/workflow/execution';
import type { Source } from '../connection.ts';
import { text } from '../stored.ts';
import type {
	InspectedAttemptsType,
	InspectedHistoryType,
	InspectedHostsType,
	InspectedProgressType,
	InspectedQueueType,
	InspectedWaitsType,
	InspectionOptionsType,
	InspectionType,
	QueueOptions,
} from '../inspection.ts';
import type {
	DispatchesOptionsType,
	ExplanationType,
	InspectedCapacityType,
	InspectedDispatchesType,
	InspectedKeysType,
	InspectedScopesType,
	ScopesOptionsType,
} from './schemas.ts';
import { runs } from './runs.ts';
import { queue } from './queue.ts';
import { fair } from './fair.ts';
import { explain } from './explain.ts';

export {
	AttemptsSchema,
	HistorySchema,
	HostsSchema,
	InspectedJobSchema,
	InspectedRunSchema,
	InspectionOptionsSchema,
	InspectionSchema,
	ProgressSchema,
	QueueOptionsSchema,
	QueueSchema,
	WaitsSchema,
} from '../inspection.ts';
export type {
	InspectedAttemptsType,
	InspectedHistoryType,
	InspectedHostsType,
	InspectedProgressType,
	InspectedQueueType,
	InspectedRunType,
	InspectedWaitsType,
	InspectionOptionsType,
	InspectionType,
	QueueOptions,
} from '../inspection.ts';

export * from './schemas.ts';

/**
 * Read-only methods use one repeatable-read transaction per call. Cursors do not hold snapshots across calls.
 */
export interface Inspector {
	/** Inspect one exact reference and a page of its activity jobs. */
	inspect(ref: ReferenceType, options?: InspectionOptionsType): Promise<InspectionType>;
	/** Read attempts, optionally for one job belonging to this exact run. */
	attempts(
		ref: ReferenceType,
		options?: InspectionOptionsType & { readonly job?: string },
	): Promise<InspectedAttemptsType>;
	/** Read saved timer, event, and child waits, without their payloads. */
	waits(ref: ReferenceType, options?: InspectionOptionsType): Promise<InspectedWaitsType>;
	/** Read latest accepted progress metadata; use client.watch for current application progress values. */
	progress(ref: ReferenceType, options?: InspectionOptionsType): Promise<InspectedProgressType>;
	/**
	 * Resume durable lifecycle history. A removed cursor prefix or interior hole raises
	 * inspection_history_gap.
	 */
	history(ref: ReferenceType, options?: InspectionOptionsType): Promise<InspectedHistoryType>;
	/** List a caller-authorized scope; unfinished states are the default. */
	queue(options: QueueOptions): Promise<InspectedQueueType>;
	/** List namespace-level host registration and claim capacity. */
	hosts(options?: InspectionOptionsType): Promise<InspectedHostsType>;
	/** List scope policies at or under a prefix, with ready and live claimed jobs of each subtree. */
	scopes(options?: ScopesOptionsType): Promise<InspectedScopesType>;
	/** List constraint keys with the live claims that name each one. */
	constraints(options?: InspectionOptionsType): Promise<InspectedKeysType>;
	/** List capacity units per owner and dimension, and how many are held by claims or external work. */
	capacity(options?: InspectionOptionsType): Promise<InspectedCapacityType>;
	/** Read per-minute claim totals of one scope prefix of at most 3 segments. */
	dispatches(options: DispatchesOptionsType): Promise<InspectedDispatchesType>;
	/** Run the claim's tests on one job of this run and report each one, in order. */
	explain(ref: ReferenceType, job: string): Promise<ExplanationType>;
}
/**
 * Create an inspector without opening connections, migrating, or taking ownership of the pool.
 * Authorize run references and queue scopes in the application. Each call has a five-second statement
 * timeout and at most 100 returned rows. Aggregate counts may still scan the selected run or scope.
 *
 * @example
 * ```ts
 * const operations = postgres.inspector({ database, namespace: 'imports' });
 * const current = await operations.inspect(ref);
 * const changes = await operations.history(ref, { limit: 50 });
 * // Consume pages while changes.hasMore. Persist changes.next to catch later commits after restart.
 * ```
 */
export function inspector(options: { readonly database: Source; readonly namespace: string }): Inspector {
	const context = { namespace: text(options.namespace, 128), database: options.database };
	return {
		...runs(context),
		...queue(context),
		...fair(context),
		explain: (ref, job) => explain(context, ref, job),
	};
}
