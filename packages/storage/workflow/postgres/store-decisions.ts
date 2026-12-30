import { ExecutionError } from '@okikio/workflow';
import { decode, encode, OutcomeSchema } from '@okikio/workflow/execution';
import type {
	ActivationType,
	AttemptType,
	Claim,
	ContinuationType,
	IntentType,
	JobType,
	OutcomeType,
	SavedStep,
} from '@okikio/workflow';
import { cleanups, history, jobs, maintenance, runs } from './statements/mod.ts';
import * as continuation from './continuation.ts';
import { exec, iso, on, one, rows, RunSchema, type RunType, terminal } from './queries.ts';
import { readRun, referenceOf } from './admission.ts';
import { applyOutcome, exitRun, finishCleanup, recordOutcome, settleRun, startCleanup } from './finish.ts';
import { saveInstruction } from './instructions.ts';
import { refund, settle } from './claim.ts';
import { checkpoint, replayRows } from './checkpoint.ts';
import type { StoreSession } from './session.ts';

/**
 * Extend a live activation or activity claim after checking its host and run.
 * An activity keeps its original deadline: renewal extends permission to work,
 * but does not grant more total time to finish the attempt.
 */
async function runRenew(session: StoreSession, claim: Claim): Promise<void> {
	await session.transaction(async (transaction) => {
		const { run } = await session.guard(transaction, claim, claim.jobId === claim.runId);
		if (claim.jobId === claim.runId) {
			await exec(transaction, runs.extend(session.namespace, run.id, run.policy.claims.leaseMs));
		} else {
			await exec(transaction, jobs.extend(session.namespace, claim.jobId, run.policy.claims.leaseMs));
		}
	});
}

/** Keep the privately validated row only for this exact claim. Application
 * code can change its activation object, so it must never supply the policy
 * used to authorize the next checkpoint. The weak key ends reuse on handoff. */
const snapshots = new WeakMap<Claim, RunType>();

/**
 * Return a completed step during replay, or save its requested work and waiting state together.
 * A job cannot become visible without its instruction. A worker result cannot be lost to a later waiting update.
 * The shared run lock orders those changes even when different containers advance and complete the work.
 */
async function runInstruction(
	session: StoreSession,
	activation: ActivationType,
	intent: IntentType,
	options = { park: true },
): Promise<OutcomeType | undefined> {
	session.assert();
	const claim = activation.claim;
	const snapshot = session.claims.has(claim) ? snapshots.get(claim) : undefined;
	const local = intent.type === 'step' || intent.type === 'control';
	if (snapshot && local && !options.park) {
		const saved = await checkpoint(session, claim, snapshot, intent);
		if (saved) return saved.outcome;
	}
	return await session.transaction(async (transaction) => {
		if (snapshot && local) {
			const host = { id: claim.hostId, generation: claim.hostGeneration };
			const locked = await one(transaction, runs.lockLocal(session.namespace, claim.runId, host));
			if (locked) {
				const run = snapshot;
				if (locked.epoch !== claim.epoch || locked.policyhash !== run.policyhash) {
					throw new ExecutionError('stale_claim');
				}
				// Start a fresh snapshot AFTER acquiring the lock. This must see all writes
				// that finished while this transaction waited for the previous checkpoint.
				const state = await one(
					transaction,
					history.checkpoint(session.namespace, run.id, intent.path, {
						generation: claim.generation,
						host: claim.hostId,
						hostGeneration: claim.hostGeneration,
					}),
				);
				if (!state?.valid) throw new ExecutionError('stale_claim');
				return await saveInstruction(session.scope, transaction, run, intent, options, state.found ? undefined : state);
			}
		}
		const { run } = await session.guard(transaction, claim, true);
		return await saveInstruction(session.scope, transaction, run, intent, options);
	});
}

/** Keep the run lock only for the read. User code and codecs run after the transaction returns. */
async function readSteps(session: StoreSession, activation: ActivationType): Promise<readonly SavedStep[]> {
	session.assert();
	const claim = activation.claim;
	if (!session.claims.has(claim)) throw new ExecutionError('claim_binding');
	const { run, entries } = await replayRows(session, claim) ?? await session.transaction(async (transaction) => {
		const { run } = await session.guard(transaction, claim, true);
		return { run, entries: await rows(transaction, history.steps(session.namespace, run.id)) };
	});
	if (claim.jobId === claim.runId) snapshots.set(claim, run);
	return entries.map((entry) => ({
		...entry,
		outcome: entry.outcome === null ? null : OutcomeSchema.parse(entry.outcome),
	}));
}

/** No completion can fall between the final check and the saved waiting state. */
async function runPark(
	session: StoreSession,
	activation: ActivationType,
	pending: readonly string[],
	requests: readonly IntentType[] = [],
): Promise<void> {
	await session.transaction(async (transaction) => {
		const { run } = await session.guard(transaction, activation.claim, true);
		if (pending.length === 0) throw new ExecutionError('empty_wait');
		// The same run lock protects every insert and the final wake check. A conflict
		// on the last sibling rolls back all earlier jobs, including their reservations.
		if (requests.length) {
			const waiting = new Set(pending);
			for (const request of requests) {
				if (
					!waiting.delete(request.path) ||
					!(request.type === 'activity' || (request.type === 'child-workflow' && !request.discard))
				) throw new ExecutionError('replay_conflict');
				await saveInstruction(session.scope, transaction, run, request, { park: false });
			}
		}
		const scopes = pending.filter((path) => path.startsWith('@cleanup:')).map((path) => path.slice(9));
		const ordinary = pending.filter((path) => !path.startsWith('@cleanup:'));
		const completed = ordinary.length
			? await rows(transaction, history.outcomes(session.namespace, run.id, ordinary))
			: [];
		if (completed.length !== new Set(ordinary).size) throw new ExecutionError('replay_conflict');
		let cleanupReady = false;
		for (const scope of scopes) {
			if (!await one(transaction, cleanups.unfinished(session.namespace, run.id, scope))) cleanupReady = true;
		}
		const woken = cleanupReady || completed.some((step) => step.outcome !== null);
		await exec(transaction, runs.rest(session.namespace, run.id, woken ? 'ready' : 'waiting'));
	});
}

/** A removed nested step must block replay just like a removed root step. */
async function runVerify(
	session: StoreSession,
	activation: ActivationType,
	parent: string,
	instructions: number,
): Promise<void> {
	await session.transaction(async (transaction) => {
		const { run } = await session.guard(transaction, activation.claim, true);
		const nested = (await one(transaction, history.count(session.namespace, run.id, parent)))!.count;
		if (nested !== instructions) throw new ExecutionError('replay_conflict');
	});
}

/** Winner selection and permission revocation share the parent run lock with activity writes. */
async function runChoose(
	session: StoreSession,
	activation: ActivationType,
	path: string,
	key: string,
): Promise<string> {
	return await session.transaction(async (transaction) => {
		const { run } = await session.guard(transaction, activation.claim, true);
		const entry = await one(transaction, history.race(session.namespace, run.id, path));
		if (!entry || !Array.isArray(entry.branches) || !entry.branches.includes(key)) {
			throw new ExecutionError('race_binding');
		}
		if (entry.outcome !== null) {
			const saved = OutcomeSchema.parse(entry.outcome);
			if (saved.type !== 'success') throw new ExecutionError('race_binding');
			return decode(saved.value) as string;
		}
		const outcome: OutcomeType = { type: 'cancelled', reason: 'Another race branch finished.' };
		for (const loser of entry.branches as string[]) {
			if (loser === key) continue;
			const prefix = `${path}/${encodeURIComponent(loser)}/`;
			await exec(transaction, jobs.revokeAttempts(session.namespace, run.id, { prefix }));
			await exec(transaction, jobs.revoke(session.namespace, run.id, { prefix }, outcome));
			const abandoned = await rows(transaction, history.abandoned(session.namespace, run.id, prefix));
			for (const step of abandoned) {
				if (!await recordOutcome(session.scope, transaction, run, step.path, outcome)) {
					throw new ExecutionError('history_limit');
				}
			}
		}
		if (
			!await recordOutcome(session.scope, transaction, run, path, {
				type: 'success',
				value: encode(key, run.policy.limits.resultBytes),
			})
		) {
			throw new ExecutionError('history_limit');
		}
		return key;
	});
}

/** Save a bounded continuation and finish this segment's cleanup before publishing its successor. */
async function runContinue(
	session: StoreSession,
	activation: ActivationType,
	request: ContinuationType,
	instructions: number,
): Promise<void> {
	await session.transaction(async (transaction) => {
		const { run } = await session.guard(transaction, activation.claim, true);
		await continuation.request(on(transaction), { namespace: session.namespace, run, request, instructions });
		await settleRun(session.scope, transaction, await readRun(session.scope, transaction, run.id));
	});
}

/** Verify the complete root instruction count before freezing the workflow intended exit. */
async function runFinish(
	session: StoreSession,
	activation: ActivationType,
	outcome: OutcomeType,
	instructions: number,
): Promise<void> {
	await session.transaction(async (transaction) => {
		const { run } = await session.guard(transaction, activation.claim, true);
		const roots = (await one(transaction, history.count(session.namespace, run.id, null)))!.count;
		if (roots !== instructions) throw new ExecutionError('replay_conflict');
		await exitRun(session.scope, transaction, run, OutcomeSchema.parse(outcome));
	});
}

/** Close a branch without closing the run. Registrations are durable before this method can start them. */
async function runCleanupScope(session: StoreSession, activation: ActivationType, parent: string): Promise<boolean> {
	return await session.transaction(async (transaction) => {
		const { run } = await session.guard(transaction, activation.claim, true);
		return await startCleanup(session.scope, transaction, run, parent);
	});
}

/** Persist a blocking reason only while this activation still holds the live claim. */
async function runBlock(session: StoreSession, activation: ActivationType, reason: string): Promise<void> {
	await session.transaction(async (transaction) => {
		await session.guard(transaction, activation.claim, true);
		await exec(transaction, runs.block(session.namespace, activation.ref.id, reason, true));
	});
}

/** Validate live permission and persist the attempt result plus its next action in the same transaction. */
async function runComplete(
	session: StoreSession,
	job: JobType,
	outcome: OutcomeType,
	disposition: 'transient' | 'permanent' | 'unknown',
): Promise<void> {
	await session.transaction(async (transaction) => {
		const { run, job: current } = await session.guard(transaction, job.claim);
		await applyOutcome(session.scope, transaction, run, current!, OutcomeSchema.parse(outcome), disposition);
		// Correct the job's fairness charge toward the time it really held its units. This is the last write, so the
		// busy node rows of a band or a large tenant stay locked only until the commit that follows.
		await settle(transaction, session.namespace, current!, session.expected);
	});
}

/**
 * Rebuild progress from saved rows after process loss. A live JS timer or notification is never required.
 * First expire abandoned attempts, then wake workflow advances, due timers, and child waits.
 * Retry only activities whose saved rules allow repetition; otherwise retain a blocked result for inspection.
 */
async function runRecover(session: StoreSession, limit: number): Promise<void> {
	if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
		throw new RangeError('Recovery limit must be 1..1000.');
	}
	// Filter inactive owners before the limit so retained history cannot starve live recovery.
	// Recheck each candidate while holding its run and job locks.
	const expired = await rows(session.database, jobs.lostClaims(session.namespace, limit));
	for (const candidate of expired) {
		await session.transaction(async (transaction) => {
			const run = await readRun(session.scope, transaction, candidate.run, true);
			const job = await one(transaction, jobs.lostClaim(session.namespace, candidate.id));
			if (!job || !['ready', 'waiting', 'advancing', 'settling'].includes(run.state)) return;
			const rules = job.rules as AttemptType;
			await applyOutcome(session.scope, transaction, run, job, {
				type: 'fault',
				code: 'abandoned',
				message: 'Attempt lost its execution authority.',
			}, rules.recovery === 'retry' ? 'transient' : 'unknown');
			await exec(transaction, jobs.abandon(session.namespace, job.id, job.generation));
			await refund(transaction, session.namespace, job.id);
		});
	}
	await session.transaction(async (transaction) => {
		for (const run of await rows(transaction, maintenance.expired(session.namespace, limit))) {
			await exec(transaction, runs.rest(session.namespace, run.id, 'ready'));
		}
	});
	const waits = await rows(session.database, history.wakeable(session.namespace, limit));
	for (const wait of waits) {
		await session.transaction(async (transaction) => {
			const run = await readRun(session.scope, transaction, wait.run, true);
			if (!['waiting', 'ready', 'advancing'].includes(run.state)) return;
			const entry = await one(transaction, history.pending(session.namespace, run.id, wait.path));
			if (!entry) return;
			let outcome: OutcomeType;
			if (entry.child) {
				const child = await readRun(session.scope, transaction, entry.child);
				if (!terminal.includes(child.state) || !child.outcome) return;
				outcome = child.outcome;
			} else {outcome = {
					type: 'success',
					value: encode(
						entry.type === 'wait-event' ? { type: 'timeout' } : iso(entry.due!),
						run.policy.limits.resultBytes,
					),
				};}
			if (!await recordOutcome(session.scope, transaction, run, entry.path, outcome)) return;
			await exec(transaction, runs.wake(session.namespace, run.id));
		});
	}
	// Child cleanup has its own run. Observe it without holding child and parent locks together.
	const finished = await rows(session.database, cleanups.finished(session.namespace, limit));
	for (const cleanup of finished) {
		await session.transaction(async (transaction) => {
			const run = await readRun(session.scope, transaction, cleanup.run, true);
			if (!['ready', 'waiting', 'advancing', 'settling'].includes(run.state)) return;
			if ((await one(transaction, cleanups.state(session.namespace, run.id, cleanup.path)))?.state !== 'running') {
				return;
			}
			const child = await readRun(session.scope, transaction, cleanup.child!);
			if (child.state === 'blocked') {
				// The child owns its repair budget. Leave the parent waiting, with a diagnostic reason.
				if (run.reason !== 'cleanup_child_blocked') {
					await exec(transaction, runs.note(session.namespace, run.id, 'cleanup_child_blocked'));
				}
				return;
			}
			// A child can be repaired between discovery and this read; wait for its new terminal result.
			if (!terminal.includes(child.state) || child.outcome === null) return;
			await finishCleanup(session.scope, transaction, run, cleanup.path, cleanup.scope, child.outcome!);
		});
	}
	const children = await rows(session.database, maintenance.orphans(session.namespace, limit));
	for (const child of children) {
		await session.cancelRun(referenceOf(session.scope, RunSchema.parse(child)), 'Parent cancelled.');
	}
}
export {
	readSteps,
	runBlock,
	runChoose,
	runCleanupScope,
	runComplete,
	runContinue,
	runFinish,
	runInstruction,
	runPark,
	runRecover,
	runRenew,
	runVerify,
};
