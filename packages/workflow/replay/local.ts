/** Schedule independent reads inside a single activation. @module */
import * as result from '@okikio/result';
import { ExecutionError } from '../execution.ts';
import { MAX_ACTIVE_CHILDREN } from '../scope.ts';
import type { WorkflowMapEntry, WorkflowOperation } from '../types.ts';

type Branch = (
	operation: WorkflowOperation<unknown, unknown>,
	path: string,
	key: string,
) => Promise<{ done: false } | { done: true; value: unknown }>;

interface Group {
	readonly entries: readonly WorkflowMapEntry[];
	readonly path: string;
	readonly branch: Branch;
	readonly settle: boolean;
	readonly values: unknown[];
	next: number;
	stopped: boolean;
}

/** Take the next item synchronously. A lane stays occupied through the commit.
 * A rejected call stops admission but never abandons sibling writes in flight. */
async function consume(group: Group): Promise<void> {
	try {
		while (!group.stopped && group.next < group.entries.length) {
			const index = group.next++;
			const { key, operation } = group.entries[index]!;
			const turn = await group.branch(operation, group.path, key);
			if (!turn.done) throw new ExecutionError('step_commit');
			group.values[index] = group.settle ? result.ok(turn.value) : turn.value;
		}
	} catch (error) {
		group.stopped = true;
		throw error;
	}
}

/** Wait for every started lane, even after a fault. An uncertain commit must
 * reach recovery before another error can turn the run into a terminal failure. */
export async function localValues(
	entries: readonly WorkflowMapEntry[],
	path: string,
	concurrency: number,
	settle: boolean,
	branch: Branch,
): Promise<unknown[]> {
	const group: Group = { entries, path, branch, settle, values: [], next: 0, stopped: false };
	const size = Math.min(entries.length, concurrency, MAX_ACTIVE_CHILDREN);
	const lanes = Array.from({ length: size }, () => consume(group));
	const failures = (await Promise.allSettled(lanes)).filter((row) => row.status === 'rejected');
	if (failures.length) {
		const uncertain = failures.find((row) =>
			row.reason instanceof ExecutionError && row.reason.code === 'step_commit_unknown'
		);
		const storage = failures.find((row) => row.reason instanceof ExecutionError);
		throw (uncertain ?? storage ?? failures[0]!).reason;
	}
	return group.values;
}
