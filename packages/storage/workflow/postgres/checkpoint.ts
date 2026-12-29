/** Commit one local result without a client wait between SQL statements. @module */
import type { Sql } from 'postgres';
import { type CompiledType, cte, toQuery } from '@okikio/sql/postgres';
import type { Claim, IntentType, OutcomeType } from '@okikio/workflow';
import { address } from '@okikio/workflow/execution';
import { referenceOf } from './admission.ts';
import { isPool } from './connection.ts';
import { size, stepAnswer } from './instructions.ts';
import type { RunType } from './queries.ts';
import { type StoreSession, timeouts } from './session.ts';
import { history, runs } from './statements/mod.ts';

/** The driver needs unsent tagged queries to put them behind one protocol Sync. */
function pending(pool: Sql, query: CompiledType) {
	return pool(query.strings, ...query.values as never[]);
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
	return { rule, lock, budget };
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
		plans.set(claim, prepared);
	}
	const { rule, lock, budget } = prepared;
	if (!rule) return;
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
	const insert = toQuery(history.commitLocal(session.namespace, run.id, budget, {
		type: intent.type,
		path: intent.path,
		fingerprint: intent.fingerprint,
		parent: intent.parent,
		branches: intent.branches,
		outcome: outcome ?? null,
		bytes,
		maxInstructions: rule.maxInstructions,
		remainingBytes: run.policy.limits.historyBytes - bytes,
	}));
	const [, , inserted] = await pool.batch([pending(pool, timeouts), pending(pool, lock), pending(pool, insert)]);
	if (inserted.length === 1) return { outcome };
}
