/** A worker can forget every entry without losing durable work. @module */
import { AsyncDisposableStack, asyncDispose } from '@okikio/dispose';
import type { ActivationType, Claim, SavedStep } from '../persistence.ts';
import type { WorkflowCompletionAny, WorkflowImplementation, WorkflowInstruction } from '../types.ts';

/** The root is suspended at a yield. Branches still rebuild from saved answers. */
export interface Cursor {
	readonly iterator: Generator<WorkflowInstruction, unknown, WorkflowCompletionAny>;
	readonly keys: Set<string>;
	readonly roots: Map<string, string>;
	command?: WorkflowInstruction;
	/** A custom branch may already be exhausted. Replay the parent to construct it again. */
	rebuild?: boolean;
	batch?: Batch;
}

/**
 * A root map can finish out of order. Preserve values in their input slots and
 * revisit only active branches. The next index admits new work as slots free up.
 */
export interface Batch {
	readonly path: string;
	readonly values: unknown[];
	readonly completed: Set<string>;
	active: number[];
	next: number;
}

interface Entry {
	readonly cursor: Cursor;
	readonly lifetime: AsyncDisposableStack;
	readonly claim: Claim;
	readonly program: WorkflowImplementation;
	readonly binding: string;
}

/** The same run can be repaired or moved between hosts. Never carry JS state across either boundary. */
function consecutive(previous: Claim, current: Claim): boolean {
	return previous.epoch === current.epoch && previous.hostId === current.hostId &&
		previous.hostGeneration === current.hostGeneration && previous.generation + 1 === current.generation;
}

/** A stable policy hash alone cannot identify the input and placement of a segment. */
function binding(activation: ActivationType, policy: string): string {
	return JSON.stringify([policy, activation.input, activation.location]);
}

/** A completed answer is immutable within a repair epoch. A new claim still has to see
 * every root we consumed, including the wait, before it can reuse local variables.
 */
function matches(cursor: Cursor, rows: readonly SavedStep[]): boolean {
	let roots = 0;
	for (const row of rows) {
		if (row.parent !== null) continue;
		if (cursor.roots.get(row.path) !== row.fingerprint) return false;
		roots++;
	}
	return roots === cursor.roots.size;
}

/** One bounded collection per worker. Take removes the entry before any caller can run user code. */
export class LiveRuns implements AsyncDisposable {
	readonly #limit: number;
	readonly #waiting = new Map<string, Entry>();
	constructor(limit: number) {
		if (!Number.isSafeInteger(limit) || limit < 1) {
			throw new RangeError('Suspension capacity must be a positive safe integer.');
		}
		this.#limit = limit;
	}

	/** A mismatch drops local state. Normal replay then checks the full program for conflicts. */
	async take(
		activation: ActivationType,
		program: WorkflowImplementation,
		policy: string,
		rows: readonly SavedStep[],
	): Promise<Entry | undefined> {
		const id = activation.ref.id;
		const entry = this.#waiting.get(id);
		if (!entry) return;
		this.#waiting.delete(id);
		if (
			consecutive(entry.claim, activation.claim) && entry.program === program &&
			entry.binding === binding(activation, policy) && matches(entry.cursor, rows)
		) return entry;
		await entry.lifetime.disposeAsync();
	}

	/** Only a successful publish can transfer ownership. Never hold the activation lease here.
	 * A slow publisher can finish after the next worker turn. Keep the newer continuation.
	 */
	async park(
		activation: ActivationType,
		program: WorkflowImplementation,
		policy: string,
		cursor: Cursor,
		lifetime: AsyncDisposableStack,
	): Promise<void> {
		if (cursor.rebuild) return;
		const id = activation.ref.id;
		const prior = this.#waiting.get(id);
		if (prior && prior.claim.generation >= activation.claim.generation) return;
		this.#waiting.delete(id);
		const entry = {
			claim: activation.claim,
			program,
			binding: binding(activation, policy),
			cursor,
			lifetime: lifetime.move(),
		};
		this.#waiting.set(id, entry);
		if (prior) await prior.lifetime.disposeAsync();
		if (this.#waiting.size <= this.#limit) return;
		const first = this.#waiting.entries().next().value!;
		this.#waiting.delete(first[0]);
		await first[1].lifetime.disposeAsync();
	}

	/** A graceful shutdown closes child contexts, without running abandoned generator finally blocks. */
	async [asyncDispose](): Promise<void> {
		await using cleanup = new AsyncDisposableStack();
		for (const entry of this.#waiting.values()) cleanup.use(entry.lifetime);
		this.#waiting.clear();
	}
}
