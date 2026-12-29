/**
 * Rebuild a workflow by feeding saved answers back into its generator.
 *
 * A generator describes the next operation; it must not perform an external write
 * while being rebuilt. When a requested answer is absent, storage retains the wait
 * and this turn returns. A validated live cursor can resume the suspended root.
 * After eviction or handoff the generator starts again and reuses saved answers.
 * @module
 */

import type { Batch, Cursor } from './live.ts';
import * as result from '@okikio/result';
import { CancelledError, FaultError } from '../errors.ts';
import { localValues } from './local.ts';
import { local, repeatable } from '../operation-identity.ts';
import { sleep } from '../instructions.ts';
import { ExecutionError } from '../execution.ts';
import * as retry from '../retry.ts';
import type {
	WorkflowCompletionAny,
	WorkflowControlInstruction,
	WorkflowInstruction,
	WorkflowOperation,
} from '../types.ts';

/** A suspended program retains paths, not live promises or worker slots. */
type Turn = { readonly done: true; readonly value: unknown } | {
	readonly done: false;
	readonly pending: readonly string[];
};
/** Storage boundary. Only leaf requests and race decisions need database ownership. */
interface Steps {
	step(command: WorkflowInstruction, path: string, parent?: string): Promise<WorkflowCompletionAny | undefined>;
	choose(path: string, key: string): Promise<string>;
	verify(parent: string, instructions: number): Promise<void>;
	skip?(parent: string): void;
	close?(parent: string): Promise<boolean>;
}

/**
 * Replay completed steps as values. Save every eligible sibling before parking.
 * Keep generator code free of external writes: suspension discards its JS stack.
 */
export async function replay(
	iterator: Generator<WorkflowInstruction, unknown, WorkflowCompletionAny>,
	steps: Steps,
	cursor?: Cursor,
): Promise<Turn> {
	/** Walk one sequential branch. Root positions retain the existing stored path format. */
	async function walk(
		program: Generator<WorkflowInstruction, unknown, WorkflowCompletionAny>,
		parent?: string,
	): Promise<Turn> {
		let resume: WorkflowCompletionAny | undefined;
		// The authored position forms part of the saved instruction path. Reordering changes replay identity.
		const root = parent === undefined ? cursor : undefined;
		let waiting = root?.command;
		let index = 0;
		if (waiting && root) index = root.roots.size - 1;
		const keys = root?.keys ?? new Set<string>();
		try {
			for (;;) {
				if (resume?.type === 'fault') throw new FaultError(resume.fault);
				if (resume?.type === 'cancelled') throw new CancelledError(resume.reason);
				// Resume authored code only with the recorded completion for its prior request.
				// The generator may calculate local values, then yields the next operation to save.
				// A parked yield has already called next(). Revisit its instruction to
				// retrieve the answer before sending anything into the generator.
				let next: IteratorResult<WorkflowInstruction, unknown>;
				if (waiting) next = { done: false, value: waiting };
				else next = resume === undefined ? program.next() : program.next(resume);
				if (next.done) {
					if (parent !== undefined) {
						await steps.verify(parent, index);
						if (steps.close && !await steps.close(parent)) return { done: false, pending: [`@cleanup:${parent}`] };
					}
					return { done: true, value: next.value };
				}
				const command = next.value;
				if (!waiting && command.key !== undefined) {
					if (keys.has(command.key)) throw new ExecutionError('duplicate_instruction');
					keys.add(command.key);
				}
				waiting = undefined;
				if (root) {
					root.command = command;
					// Once the parent advances, it no longer needs the last control's children.
					root.rebuild = false;
				}
				const position = `${index++}:${command.key ?? ''}`;
				const path = parent === undefined ? position : `${parent}/${position}`;
				if (command.category === 'control') {
					const saved = await steps.step(command, path, parent);
					try {
						const turn = await control(command, path, saved, root);
						if (!turn.done) return turn;
						if (root) delete root.batch;
						resume = { type: 'success', value: turn.value };
					} catch (failure) {
						if (terminal(failure)) throw failure;
						if (root) delete root.batch;
						resume = { type: 'failure', failure };
					}
				} else {
					resume = await steps.step(command, path, parent);
					if (resume === undefined) return { done: false, pending: [path] };
				}
			}
		} catch (error) {
			if (parent !== undefined && !(error instanceof ExecutionError)) {
				await steps.verify(parent, index);
				if (steps.close && !await steps.close(parent)) return { done: false, pending: [`@cleanup:${parent}`] };
			}
			throw error;
		}
	}
	/** A fault or cancellation must not become a settled business failure or a logical retry. */
	function terminal(reason: unknown): boolean {
		return reason instanceof FaultError || reason instanceof CancelledError || reason instanceof ExecutionError;
	}
	/** Each branch rebuilds its own iterator. Its first unfinished leaf is the saved continuation point. */
	function branch(operation: WorkflowOperation<unknown, unknown>, path: string, key: string): Promise<Turn> {
		// A generator object cannot rewind to replay a branch or its cleanup.
		// Rebuild the parent on the next claim if this control has to wait.
		if (cursor && !repeatable(operation)) cursor.rebuild = true;
		return walk(
			operation[Symbol.iterator](),
			`${path}/${encodeURIComponent(key)}`,
		);
	}
	/** Controls share the public operation shape with local execution; storage replaces live branch promises. */
	async function control(
		command: WorkflowControlInstruction,
		path: string,
		saved?: WorkflowCompletionAny,
		root?: Cursor,
	): Promise<Turn> {
		if (command.type === 'retry') {
			for (let attempt = 1;; attempt++) {
				try {
					return await branch(command.operation, path, `attempt:${attempt}`);
				} catch (error) {
					if (terminal(error) || attempt >= command.maximumAttempts) throw error;
					if (command.delay !== undefined) {
						const turn = await branch(
							sleep(retry.delay(command, path, attempt).toString()),
							path,
							`retry-delay:${attempt}`,
						);
						if (!turn.done) return turn;
					}
				}
			}
		}
		if (command.type === 'race') {
			// A saved winner is authoritative on replay. Finish loser cleanup before returning that winner.
			if (saved?.type === 'success') {
				const key = saved.value as string;
				const winner = command.operations[key];
				if (!winner) throw new ExecutionError('race_binding');
				for (const loser of Object.keys(command.operations).filter((entry) => entry !== key)) {
					const scope = `${path}/${encodeURIComponent(loser)}`;
					steps.skip?.(scope);
					if (steps.close && !await steps.close(scope)) {
						// The saved winner is deliberately unread until cleanup finishes. Recheck
						// this race on the next activation instead of treating its prefix as removed.
						steps.skip?.(path);
						return { done: false, pending: [`@cleanup:${scope}`] };
					}
				}
				const turn = await branch(winner, path, key);
				return turn.done ? { done: true, value: { key, value: turn.value } } : turn;
			}
			const pending: string[] = [];
			let first:
				| { key: string; type: 'success'; value: unknown }
				| { key: string; type: 'failure'; error: unknown }
				| undefined;
			for (const [key, operation] of Object.entries(command.operations).sort(([a], [b]) => a.localeCompare(b))) {
				try {
					const turn = await branch(operation, path, key);
					if (turn.done) first ??= { key, type: 'success', value: turn.value };
					else pending.push(...turn.pending);
				} catch (failure) {
					if (failure instanceof ExecutionError) throw failure;
					first ??= { key, type: 'failure', error: failure };
				}
			}
			if (!first) return { done: false, pending };
			// Persist the winner before closing losers so another replay cannot select a different result.
			await steps.choose(path, first.key);
			for (const loser of Object.keys(command.operations).filter((entry) => entry !== first.key)) {
				const scope = `${path}/${encodeURIComponent(loser)}`;
				steps.skip?.(scope);
				if (steps.close && !await steps.close(scope)) return { done: false, pending: [`@cleanup:${scope}`] };
			}
			if (first.type === 'failure') throw first.error;
			return { done: true, value: { key: first.key, value: first.value } };
		}
		const entries = command.type === 'map'
			? command.entries
			: Object.entries(command.operations).map(([key, operation]) => ({ key, operation }));
		const concurrency = command.concurrency ?? entries.length;
		// Only direct reads are independent. Mixed branches can share a saved
		// wait, cleanup stack or race decision and must retain their admission order.
		if (concurrency > 1 && entries.length > 1 && entries.every((entry) => local(entry.operation))) {
			const values = await localValues(entries, path, concurrency, command.failure === 'settle', branch);
			const value = command.type === 'map'
				? values
				: Object.fromEntries(entries.map(({ key }, index) => [key, values[index]]));
			return { done: true, value };
		}
		const batch: Batch = root?.batch ?? { path, active: [], next: 0, completed: new Set(), values: [] };
		if (root) root.batch = batch;
		// Unfinished branches get their turn before a new branch can start.
		// Each completed branch frees a slot immediately. A skipped branch cannot
		// move an answer ahead of another one because values retain input indices.
		const previous = batch.active;
		batch.active = [];
		const pending: string[] = [];
		let priority = 0;
		while (batch.active.length < concurrency && (priority < previous.length || batch.next < entries.length)) {
			const index = priority < previous.length ? previous[priority++]! : batch.next++;
			const { key, operation } = entries[index]!;
			try {
				const turn = await branch(operation, path, key);
				if (!turn.done) {
					batch.active.push(index);
					pending.push(...turn.pending);
					continue;
				}
				batch.values[index] = command.failure === 'settle' ? result.ok(turn.value) : turn.value;
			} catch (failure) {
				if (terminal(failure) || command.failure !== 'settle') throw failure;
				batch.values[index] = result.fail(failure);
			}
			if (root) batch.completed.add(path + '/' + encodeURIComponent(key));
		}
		if (pending.length) return { done: false, pending };
		const value = command.type === 'map'
			? batch.values
			: Object.fromEntries(entries.map(({ key }, index) => [key, batch.values[index]]));
		return { done: true, value };
	}
	return await walk(iterator);
}
