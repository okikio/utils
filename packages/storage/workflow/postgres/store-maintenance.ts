import { readReceipt } from './receipts.ts';
import * as codec from '@okikio/schema/codec';
import { ExecutionError, partition } from '@okikio/workflow';
import type { Claim, ControlOptionsType, ControlType, ReferenceType } from '@okikio/workflow';

import { cleanups, jobs, maintenance, operations, runs } from './statements/mod.ts';
import { days as aggregateDays } from './dispatches.ts';
import * as controls from './controls.ts';
import { type PruneResult, type Receipt, type ReceiptType, type WriteOptions } from './store.ts';
import { exec, one, rows, type Tx } from './queries.ts';
import { readRun } from './admission.ts';
import type { KeyPolicyType, ScopePolicyType } from './limits.ts';
import type { StoreSession } from './session.ts';

/** Pause future admissions without revoking already granted execution permission. */
function runPause(session: StoreSession, ref: ReferenceType, options: ControlOptionsType): Promise<ControlType> {
	return session.control(ref, options, true);
}

/** Resume future admissions; blocked repair requirements remain unchanged. */
function runResume(session: StoreSession, ref: ReferenceType, options: ControlOptionsType): Promise<ControlType> {
	return session.control(ref, options, false);
}

/** Set the fairness policy of one scope path, or of the namespace with `''`. See {@link Store.configureScope}. */
async function runConfigureScope(
	session: StoreSession,
	scope: string,
	policy: ScopePolicyType,
	audit?: controls.AuditType,
): Promise<{ revision: number }> {
	session.assert();
	if (scope !== '') partition.scope(scope);
	return await controls.configureScope(session.controls(), scope, policy, audit);
}

/** Set the limits of one constraint key. See {@link Store.configureConstraint}. */
async function runConfigureConstraint(
	session: StoreSession,
	key: string,
	policy: KeyPolicyType,
	audit?: controls.AuditType,
): Promise<{ revision: number }> {
	session.assert();
	return await controls.configureConstraint(session.controls(), key, policy, audit);
}

/** Stop new claims on one host by ID. See {@link Store.drainHost}. */
async function runDrainHost(
	session: StoreSession,
	id: string,
	audit: controls.AuditType,
): Promise<{ generation: number }> {
	session.assert();
	return await controls.drainHost(session.controls(), id, audit);
}

/** Run an ended root run again as a new run. See {@link Store.rerun}. */
async function runRerun(session: StoreSession, ref: ReferenceType, audit: controls.AuditType): Promise<ReferenceType> {
	return await controls.rerun(session.controls(), ref, audit);
}

/** Move one ready job to another band. See {@link Store.promote}. */
async function runPromote(
	session: StoreSession,
	ref: ReferenceType,
	job: string,
	band: 1 | 2 | 3 | 4 | 5,
	audit: controls.AuditType,
): Promise<{ readonly leaf: string }> {
	return await controls.promote(session.controls(), ref, job, band, audit);
}

/** Cancel the unfinished runs that match a filter. See {@link Store.cancelWhere}. */
async function runCancelWhere(
	session: StoreSession,
	filter: controls.CancelFilterType,
	options: controls.AuditType & { readonly limit: number; readonly dryRun?: boolean },
): Promise<controls.CancelResultType> {
	session.assert();
	return await controls.cancelWhere(session.controls(), filter, options);
}

/** Preserve every member until the whole terminal family has outlived all promised retention windows. */
async function runPrune(session: StoreSession, options: { readonly limit: number }): Promise<PruneResult> {
	if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 1000) {
		throw new RangeError('Pruning limit must be 1..1000 total rows.');
	}
	return await session.transaction(async (transaction) => {
		// Claim aggregates are not runtime rows of a family, so their expiry does not use the budget.
		await exec(transaction, operations.expire(session.namespace, aggregateDays));
		let deleted = 0, removedRuns = 0, families = 0;
		// Bound discovery as well as deletions; a family can resume across many small maintenance calls.
		for (let examined = 0; examined < 32 && deleted < options.limit; examined++) {
			const root = await one(transaction, maintenance.family(session.namespace));
			if (!root) break;
			// Delete referencing rows before their jobs and runs.
			for (const table of maintenance.order) {
				if (deleted === options.limit) break;
				deleted +=
					(await rows(transaction, maintenance.purge(table, session.namespace, root.id, options.limit - deleted)))
						.length;
			}
			if (deleted === options.limit) break;
			// The root remains discoverable until every other family run has been removed.
			const removed = await rows(transaction, maintenance.prune(session.namespace, root.id, options.limit - deleted));
			deleted += removed.length;
			removedRuns += removed.length;
			if (removed.some((row) => row.id === root.id)) families++;
		}
		const remaining = (await one(transaction, maintenance.more(session.namespace)))!;
		return { deleted, runs: removedRuns, families, more: remaining.more };
	});
}

/**
 * Record a cancellation request only while the run can still change its intended outcome. Already
 * settling or continued work reports too_late.
 */
async function runCancel(session: StoreSession, ref: ReferenceType, reason: string): Promise<'requested' | 'too_late'> {
	return await session.cancelRun(ref, reason);
}

/**
 * Grant bounded extra attempts at an inspected recovery epoch; preserve pinned history limits and
 * evidence that needs reconciliation.
 */
async function runRepair(
	session: StoreSession,
	ref: ReferenceType,
	options: { readonly actor: string; readonly reason: string; readonly epoch: number; readonly attempts: number },
): Promise<void> {
	session.reference(ref);
	if (
		!options.actor.trim() || options.actor.length > 256 || !options.reason.trim() || options.reason.length > 2048 ||
		!Number.isSafeInteger(options.attempts) ||
		options.attempts < 1 || options.attempts > 1000
	) throw new ExecutionError('repair_input');
	await session.transaction(async (transaction) => {
		const run = await readRun(session.scope, transaction, ref.id, true);
		session.matches(run, ref);
		if (run.state !== 'blocked' || run.epoch !== options.epoch) throw new ExecutionError('repair_conflict');
		if (run.reason === 'history_limit' || run.reason === 'continuation_limit') {
			throw new ExecutionError('repair_policy', 'A pinned execution bound cannot be increased by granting attempts.');
		}
		if (await one(transaction, cleanups.failedChild(session.namespace, run.id))) {
			throw new ExecutionError(
				'repair_policy',
				'A terminal failed child cleanup needs explicit reconciliation; granting local attempts cannot replace it.',
			);
		}
		const job = (await rows(transaction, jobs.repairable(session.namespace, run.id)))[0];
		await exec(
			transaction,
			cleanups.decide({
				namespace: session.namespace,
				id: crypto.randomUUID(),
				run: run.id,
				epoch: run.epoch + 1,
				actor: options.actor,
				reason: options.reason,
				action: 'repair',
			}),
		);
		if (job) await exec(transaction, jobs.restart(session.namespace, job.id, options.attempts));
		let state: 'settling' | 'waiting' | 'ready';
		if (job?.finalizer && (run.outcome !== null || run.continuation !== null)) state = 'settling';
		else state = job ? 'waiting' : 'ready';
		await exec(transaction, runs.repair(session.namespace, run.id, state));
	});
}

/** Validate current attempt permission before looking up a committed write result for retry reconciliation. */
async function runGetReceipt<Input, Value>(
	session: StoreSession,
	claim: Claim | undefined,
	options: WriteOptions<Input, Value>,
): Promise<ReceiptType<Value> | undefined> {
	return await session.transaction(async (transaction) => {
		await session.guard(transaction, claim);
		const prior = await readReceipt(session.scope, transaction, claim!, options);
		if (prior !== undefined) session.instrument.notice('postgres.workflow.receipt.reused', { job_id: claim?.jobId });
		return prior;
	});
}

/**
 * Record the duration and outcome of a guarded write, including rollback on failure.
 * Telemetry observes the write; the transaction remains the source of its result.
 */
async function runTransaction<Input, Value>(
	session: StoreSession,
	claim: Claim | undefined,
	options: WriteOptions<Input, Value>,
	callback: (transaction: Tx, receipt: Receipt<Value>) => Promise<ReceiptType<Value>>,
): Promise<ReceiptType<Value>> {
	codec.output(options.result);
	return await session.instrument.span(
		'postgres.workflow.write',
		{ job_id: claim?.jobId },
		() => session.write(claim, options, callback),
	);
}
export {
	runCancel,
	runCancelWhere,
	runConfigureConstraint,
	runConfigureScope,
	runDrainHost,
	runGetReceipt,
	runPause,
	runPromote,
	runPrune,
	runRepair,
	runRerun,
	runResume,
	runTransaction,
};
