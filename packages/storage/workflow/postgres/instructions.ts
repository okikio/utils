/** Save one workflow instruction, or return its outcome during replay. @module */
import { ExecutionError } from '@okikio/workflow';
import { address, decode, encode, OutcomeSchema } from '@okikio/workflow/execution';
import type { IntentType, OutcomeType } from '@okikio/workflow';
import { temporal } from '@okikio/duration/temporal';
import { cleanups, history, runs, shared } from './statements/mod.ts';
import { exec, iso, one, type RunType, type Tx } from './queries.ts';
import { acceptQueued, referenceOf, saveJob, type StoreScopeType } from './admission.ts';

const encoder = new TextEncoder();

/** Charge each stored answer once, separately from the request that produced it. */
export function size(value: unknown): number {
	return encoder.encode(JSON.stringify(value)).byteLength;
}

/** Apply the same binding, input and result limits to both checkpoint paths. */
export function stepAnswer(run: RunType, intent: IntentType, enabled = false): OutcomeType {
	if (!enabled || !intent.answer || !intent.input) {
		throw new ExecutionError('step_binding');
	}
	encode(decode(intent.input), run.policy.limits.inputBytes);
	const outcome = OutcomeSchema.parse(intent.answer);
	if (outcome.type === 'success') {
		// OutcomeSchema already converted the result to the canonical wire shape.
		// Bound those exact bytes, including the explicit undefined marker.
		if (size(outcome.value) > run.policy.limits.resultBytes) throw new ExecutionError('payload_limit');
	} else if (outcome.type !== 'fault') throw new ExecutionError('step_binding');
	return outcome;
}

/**
 * Return a completed step during replay, or save its requested work and waiting state together. The caller holds
 * the run lock through its claim guard, so a job cannot become visible without its instruction.
 */
export async function saveInstruction(
	store: StoreScopeType,
	transaction: Tx,
	run: RunType,
	intent: IntentType,
	options: { readonly park: boolean },
	budget?: { readonly count: number; readonly bytes: number },
): Promise<OutcomeType | undefined> {
	const found = budget ? undefined : await one(transaction, history.instruction(store.namespace, run.id, intent.path));
	if (found) {
		if (found.fingerprint !== intent.fingerprint) throw new ExecutionError('replay_conflict');
		if (found.outcome !== null) return OutcomeSchema.parse(found.outcome);
		if (options.park) await exec(transaction, runs.rest(store.namespace, run.id, 'waiting'));
		return;
	}
	const rule = run.policy.workflows.find((entry) =>
		address(entry.definition) === address(referenceOf(store, run).definition)
	);
	const count = budget?.count ?? (await one(transaction, history.count(store.namespace, run.id)))!.count;
	if (rule && count >= rule.maxInstructions) throw new ExecutionError('instruction_limit');
	// The answer is counted once below as the persisted outcome.
	let bytes = size({ ...intent, answer: undefined });
	const used = budget?.bytes ?? (await one(transaction, shared.history(store.namespace, run.id)))!.bytes;
	if (used + bytes > run.policy.limits.historyBytes) throw new ExecutionError('history_limit');
	// A sleep's due time comes from the database clock; other timers carry a saved ISO time.
	const due = intent.type === 'sleep' ? iso((await one(transaction, shared.later(intent.delay!)))!.at) : intent.due;
	let job: string | null = null;
	let child: string | null = null;
	let outcome: OutcomeType | null = null;
	if (intent.type === 'step') {
		outcome = stepAnswer(run, intent, rule?.requires.includes('workflow.steps'));
	} else if (intent.type === 'defer') {
		if (!intent.cleanup || !['activity', 'child-workflow'].includes(intent.cleanup.type)) {
			throw new ExecutionError('cleanup_binding');
		}
		if (!rule?.requires.includes('workflow.cleanup')) throw new ExecutionError('cleanup_policy');
		await exec(
			transaction,
			cleanups.defer({
				namespace: store.namespace,
				run: run.id,
				path: intent.path,
				scope: intent.parent ?? null,
				request: encode(intent.cleanup, run.policy.limits.historyBytes),
			}),
		);
		outcome = { type: 'success', value: encode(undefined, run.policy.limits.resultBytes) };
	} else if (intent.type === 'activity') {
		const rules = run.policy.activities.find((entry) => address(entry.definition) === address(intent.definition!));
		if (!rules) throw new ExecutionError('definition_policy');
		job = await saveJob(
			store,
			transaction,
			run,
			intent.path,
			intent.definition!,
			intent.input!,
			rules,
			false,
			intent.location,
			intent.affinity,
			{ scope: intent.scope, demand: intent.demand, constraints: intent.constraints },
		);
	} else if (intent.type === 'child-workflow') {
		const ref = await acceptQueued(
			store,
			transaction,
			{
				definition: intent.definition!,
				location: intent.location,
				input: intent.input!,
				policy: run.policy,
				scope: run.scope,
				key: `child:${run.id}:${intent.path}`,
			},
			run,
			'child',
			intent.cancellation,
		);
		child = ref.id;
		if (intent.discard) outcome = { type: 'success', value: encode(undefined, run.policy.limits.resultBytes) };
	} else if (intent.type === 'wait-event') {
		const other = await one(transaction, history.waiting(store.namespace, run.id, intent.event!, intent.eventKey!));
		if (other) throw new ExecutionError('event_wait_conflict');
		const delivered = await one(
			transaction,
			history.received(
				store.namespace,
				run.id,
				intent.event!,
				intent.eventKey!,
				intent.due === undefined ? undefined : temporal.Instant.from(intent.due),
			),
		);
		if (delivered) {
			outcome = {
				type: 'success',
				value: encode(
					{ type: 'received', value: decode(delivered.value as ReturnType<typeof encode>) },
					run.policy.limits.resultBytes,
				),
			};
		} else if (
			intent.due !== undefined && (await one(transaction, shared.due(temporal.Instant.from(intent.due))))!.due
		) outcome = { type: 'success', value: encode({ type: 'timeout' }, run.policy.limits.resultBytes) };
	} else if (intent.type !== 'control') {
		if ((await one(transaction, shared.due(temporal.Instant.from(due!))))!.due) {
			outcome = { type: 'success', value: encode(due, run.policy.limits.resultBytes) };
		}
	}
	if (outcome !== null) bytes += size(outcome);
	if (used + bytes > run.policy.limits.historyBytes) throw new ExecutionError('history_limit');
	await exec(
		transaction,
		history.add({
			namespace: store.namespace,
			run: run.id,
			path: intent.path,
			fingerprint: intent.fingerprint,
			type: intent.type,
			job,
			child,
			due: due === undefined ? null : temporal.Instant.from(due),
			discard: intent.discard ?? false,
			outcome,
			bytes,
			event: intent.event ?? null,
			event_key: intent.eventKey ?? null,
			parent: intent.parent ?? null,
			branches: intent.branches === undefined ? null : [...intent.branches],
		}),
	);
	if (outcome !== null) return outcome;
	if (options.park) await exec(transaction, runs.rest(store.namespace, run.id, 'waiting'));
}
