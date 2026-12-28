/** Finish a run: record outcomes, run cleanup in reverse order and apply the exit activity. @module */
import { ExecutionError } from '@okikio/workflow';
import { address, decode, encode } from '@okikio/workflow/execution';
import type { AttemptType, IntentType, OutcomeType } from '@okikio/workflow';
import { cleanups, history, jobs, runs, shared } from './statements/mod.ts';
import * as continuation from './continuation.ts';
import { exec, type JobRow, on, one, rows, type RunType, terminalState, type Tx } from './queries.ts';
import { acceptQueued, referenceOf, saveJob, type StoreScopeType } from './admission.ts';

/**
 * Freeze the intended outcome, revoke ordinary sibling attempts, then admit durable cleanup and
 * finalization.
 */
export async function exitRun(
	store: StoreScopeType,
	transaction: Tx,
	run: RunType,
	outcome: OutcomeType,
): Promise<void> {
	await exec(transaction, runs.settle(store.namespace, run.id, outcome));
	// A terminal parent no longer permits ordinary siblings to write. Retain their attempts as cancellation evidence.
	const cancelled: OutcomeType = { type: 'cancelled', reason: 'The parent workflow finished.' };
	await exec(transaction, jobs.revokeAttempts(store.namespace, run.id, { ordinary: true }));
	await exec(transaction, jobs.revoke(store.namespace, run.id, { ordinary: true }, cancelled));

	await settleRun(store, transaction, { ...run, outcome });
}

/** Run saved cleanup first, then the configured exit activity. Keep the original outcome unchanged. */
export async function settleRun(store: StoreScopeType, transaction: Tx, run: RunType): Promise<void> {
	if (!await startCleanup(store, transaction, run)) return;
	if (run.continuation !== null) {
		await continuation.rollover(on(transaction), { namespace: store.namespace, run });
		return;
	}
	const outcome = run.outcome!;
	const finalizer = run.policy.finalizers.find((entry) =>
		entry.roots.some((root) => address(root) === address(referenceOf(store, run).definition))
	);
	if (finalizer) {
		if (await one(transaction, jobs.at(store.namespace, run.id, 'finalizer'))) return;
		await saveJob(
			store,
			transaction,
			run,
			'finalizer',
			finalizer.activity,
			encode({
				run: {
					id: run.id,
					scope: run.scope,
					definition: referenceOf(store, run).definition,
					input: decode(run.input as ReturnType<typeof encode>),
				},
				exit: outcome,
			}, run.policy.limits.inputBytes + run.policy.limits.resultBytes + 8192),
			{ ...finalizer, recovery: 'retry', requires: ['postgres.transactions', 'postgres.receipts'] },
			true,
		);
	} else await exec(transaction, runs.close(store.namespace, run.id, terminalState(outcome)));
	// Recovery finds waiting parents through saved indexed rows. Do not lock a parent while holding its child lock.
}

/** Start one cleanup at a time in reverse registration order within the selected scope. */
export async function startCleanup(
	store: StoreScopeType,
	transaction: Tx,
	run: RunType,
	scope?: string,
): Promise<boolean> {
	const rows_ = await rows(transaction, cleanups.queue(store.namespace, run.id, scope));
	if (!rows_.length) return true;
	// An already-running cleanup keeps its position even if another branch registered later.
	if (rows_.some((row) => row.state === 'running')) return false;
	const next = rows_[0]!;
	if (next.state === 'failed') return false;
	const request = decode(next.request as ReturnType<typeof encode>) as IntentType;
	let job: string | null = null;
	let child: string | null = null;
	if (request.type === 'activity') {
		const rules = run.policy.activities.find((entry) => address(entry.definition) === address(request.definition!));
		if (!rules) throw new ExecutionError('cleanup_binding');
		job = await saveJob(
			store,
			transaction,
			run,
			`cleanup:${next.path}`,
			request.definition!,
			request.input!,
			rules,
			true,
			request.location,
			request.affinity,
			{ scope: request.scope, demand: request.demand, constraints: request.constraints },
		);
	} else {
		const reference = await acceptQueued(
			store,
			transaction,
			{
				definition: request.definition!,
				location: request.location,
				input: request.input!,
				policy: run.policy,
				scope: run.scope,
				key: `cleanup:${run.id}:${next.path}`,
			},
			run,
			'child',
			'independent',
		);
		child = reference.id;
	}
	await exec(transaction, cleanups.start(store.namespace, run.id, next.path, { job, child }));
	return false;
}

/** Cleanup failure blocks inspection without replacing the intended business outcome. */
export async function finishCleanup(
	store: StoreScopeType,
	transaction: Tx,
	run: RunType,
	path: string,
	scope: string | null,
	outcome: OutcomeType,
): Promise<void> {
	await exec(
		transaction,
		cleanups.end(store.namespace, run.id, path, outcome.type === 'success' ? 'completed' : 'failed', outcome),
	);
	if (outcome.type !== 'success') {
		await exec(transaction, runs.block(store.namespace, run.id, 'cleanup_exhausted'));
		return;
	}
	if (run.outcome !== null || run.continuation !== null) await settleRun(store, transaction, run);
	else {
		await startCleanup(store, transaction, run, scope ?? undefined);
		await exec(transaction, runs.wake(store.namespace, run.id, false));
	}
}

/**
 * The run lock serializes history accounting. Accepted job evidence survives even when replay history
 * has no room.
 */
export async function recordOutcome(
	store: StoreScopeType,
	transaction: Tx,
	run: RunType,
	path: string,
	outcome: OutcomeType,
): Promise<boolean> {
	const bytes = new TextEncoder().encode(JSON.stringify(outcome)).byteLength;
	const used = (await one(transaction, shared.history(store.namespace, run.id)))!.bytes;
	if (used + bytes > run.policy.limits.historyBytes) {
		await exec(transaction, runs.block(store.namespace, run.id, 'history_limit', true));
		return false;
	}
	await exec(transaction, history.record(store.namespace, run.id, path, outcome, bytes));
	return true;
}

/**
 * Completion and wake use the same run lock as admission. No waiting transition can overwrite an
 * accepted wake.
 */
export async function applyOutcome(
	store: StoreScopeType,
	transaction: Tx,
	run: RunType,
	job: JobRow,
	outcome: OutcomeType,
	disposition: 'transient' | 'permanent' | 'unknown',
): Promise<void> {
	const rules = job.rules as AttemptType;
	await exec(transaction, jobs.settle(store.namespace, job.id, job.generation, outcome.type, outcome));
	if (outcome.type !== 'success' && disposition === 'unknown') {
		await exec(transaction, jobs.block(store.namespace, job.id, outcome));
		await exec(transaction, runs.block(store.namespace, run.id, 'reconciliation'));
		return;
	}
	if (
		outcome.type !== 'success' && disposition === 'transient' && rules.retry === 'transient' &&
		job.sequence < job.budget
	) {
		const delay = Math.min(rules.delay.maximumMs, rules.delay.initialMs * 2 ** Math.min(30, job.sequence - 1));
		await exec(transaction, jobs.retry(store.namespace, job.id, outcome, delay));
		return;
	}
	await exec(
		transaction,
		jobs.finish(store.namespace, job.id, outcome.type === 'success' ? 'completed' : 'failed', outcome),
	);
	const cleanup = await one(transaction, cleanups.of(store.namespace, run.id, job.id));
	if (cleanup) {
		await finishCleanup(store, transaction, run, cleanup.path, cleanup.scope, outcome);
		return;
	}
	if (job.finalizer) {
		if (outcome.type !== 'success') {
			await exec(transaction, runs.block(store.namespace, run.id, 'finalizer_exhausted'));
			return;
		}
		await exec(transaction, runs.close(store.namespace, run.id, terminalState(run.outcome!)));
		return;
	}
	if (run.kind === 'activity') {
		await exitRun(store, transaction, run, outcome);
		return;
	}
	if (!await recordOutcome(store, transaction, run, job.path, outcome)) return;
	await exec(transaction, runs.wake(store.namespace, run.id));
}
