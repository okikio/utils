/** Commit one local result without a client wait between SQL statements. @module */
import type { Sql } from 'postgres';
import { type CompiledType, cte, decode, toQuery } from '@okikio/sql/postgres';
import type { Claim, IntentType, OutcomeType } from '@okikio/workflow';
import { address } from '@okikio/workflow/execution';
import { referenceOf } from './admission.ts';
import { parameters } from './parameters.ts';
import { isPool } from './connection.ts';
import { size, stepAnswer } from './instructions.ts';
import type { RunType } from './queries.ts';
import { ExecutionError } from '@okikio/workflow';
import { RunSchema } from './queries.ts';
import { type StoreSession, timeouts } from './session.ts';
import { history, runs } from './statements/mod.ts';

/** The driver needs unsent tagged queries to put them behind one protocol Sync. */
function pending(pool: Sql, query: CompiledType) {
	return pool(query.strings, ...query.values as never[]);
}

/**
 * Read a consistent replay snapshot in one driver call. The host and run locks
 * survive until Sync. The next statement tests the lease after any lock wait.
 * A missing lock can mean an ancestor needs locking, so discard every row in
 * that case and let the ordinary transaction check the full placement path.
 */
export async function replayRows(session: StoreSession, claim: Claim) {
	const pool = session.database;
	if (!isPool(pool) || typeof pool.batch !== 'function' || claim.jobId !== claim.runId) return;
	const host = { id: claim.hostId, generation: claim.hostGeneration };
	const lock = runs.lockReplay(session.namespace, claim.runId, host);
	const valid = runs.activation(session.namespace, claim.runId, {
		generation: claim.generation,
		host: host.id,
		hostGeneration: host.generation,
	});
	const steps = history.steps(session.namespace, claim.runId);
	const [, locked, active, entries] = await pool.batch([
		pending(pool, timeouts),
		pending(pool, toQuery(lock)),
		pending(pool, toQuery(valid)),
		pending(pool, toQuery(steps)),
	]);
	if (!locked.length) return;
	const run = RunSchema.parse(decode(lock, locked[0]!));
	if (run.epoch !== claim.epoch || active.length !== 1) throw new ExecutionError('stale_claim');
	return { run, entries: entries.map((entry) => decode(steps, entry)) };
}

// A replacement receives a different claim. Neither the result of a lock
// nor a budget balance survives even one statement batch.
const plans = new WeakMap<Claim, ReturnType<typeof plan>>();

/** Compile the immutable inputs from the store's private copy of the run. */
function plan(session: StoreSession, claim: Claim, run: RunType) {
	const namespace = session.namespace;
	const definition = address(referenceOf(session.scope, run).definition);
	const rule = run.policy.workflows.find((entry) => address(entry.definition) === definition);
	const host = { id: claim.hostId, generation: claim.hostGeneration };
	const lock = toQuery(runs.lockCheckpoint(namespace, run.id, host, claim.epoch, run.policyhash));
	const budget = cte(
		'budget',
		history.allowance(namespace, run.id, {
			generation: claim.generation,
			host: claim.hostId,
			hostGeneration: claim.hostGeneration,
		}),
	);
	if (!rule) return;
	const insert = toQuery(history.commitLocal(namespace, run.id, budget, rule.maxInstructions));
	return { rule, lock, insert };
}

/**
 * Return a receipt only after the batch commits. No receipt means the normal
 * transaction must distinguish a replay from a stale claim or an exhausted
 * budget. Never retry here on a transport error. The commit may have succeeded.
 */
export async function checkpoint(
	session: StoreSession,
	claim: Claim,
	run: RunType,
	intent: IntentType,
): Promise<{ outcome?: OutcomeType } | undefined> {
	const pool = session.database;
	if (!isPool(pool) || typeof pool.batch !== 'function') return;
	if (intent.due !== undefined || intent.event !== undefined || intent.eventKey !== undefined || intent.discard) return;
	let prepared = plans.get(claim);
	if (!prepared) {
		prepared = plan(session, claim, run);
		if (!prepared) return;
		plans.set(claim, prepared);
	}
	const { rule, lock, insert } = prepared;
	let outcome: OutcomeType | undefined;
	let bytes: number;
	try {
		if (intent.type === 'step') outcome = stepAnswer(run, intent, rule.requires.includes('workflow.steps'));
		bytes = size({ ...intent, answer: undefined });
		if (outcome) bytes += size(outcome);
	} catch {
		// A retry can supply an invalid replacement. Replay must still prefer the original.
		return;
	}
	if (bytes > run.policy.limits.historyBytes) return;
	const values = parameters(insert, {
		type: intent.type,
		path: intent.path,
		fingerprint: intent.fingerprint,
		parent: intent.parent,
		branches: intent.branches,
		outcome: outcome ?? null,
		bytes,
		remainingBytes: run.policy.limits.historyBytes - bytes,
	});
	const [, , inserted] = await pool.batch([
		pending(pool, timeouts),
		pending(pool, lock),
		pool(insert.strings, ...values as never[]),
	]);
	if (inserted.length === 1) return { outcome };
}
