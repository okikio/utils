/** Index a bounded history for one activation. No store or generator is retained between turns. @module */
import type { Batch } from './live.ts';
import { ExecutionError } from '../execution.ts';
import type { IntentType, SavedStep } from '../persistence.ts';

/** A renamed key must still collide with the old instruction at the same branch position. */
function position(path: string, parent?: string | null): string {
	const prefix = parent == null ? '' : parent + '/';
	const end = path.indexOf(':', prefix.length);
	if (!path.startsWith(prefix) || end < 0 || !/^(0|[1-9][0-9]*)$/.test(path.slice(prefix.length, end))) {
		throw new ExecutionError('replay_conflict');
	}
	return path.slice(0, end);
}

/** Saved answers never change. Park checks for answers that arrived after the read. */
export class Steps {
	readonly #saved = new Map<string, SavedStep>();
	readonly #counts = new Map<string, number>();
	readonly #cleanups = new Set<string>();
	readonly #requests: IntentType[] = [];
	constructor(rows: readonly SavedStep[], completedRoots = 0, batch?: Batch) {
		for (const row of rows) {
			// Nested paths start with the root ordinal too. An accepted cursor
			// has already consumed these answers in the same immutable epoch.
			if (completedRoots && Number(row.path.slice(0, row.path.indexOf(':'))) < completedRoots) continue;
			// Only a finished branch, including its cleanup, can supply a cached
			// value. Branch keys are URI-encoded, so a slash starts a nested scope.
			if (batch && row.parent?.startsWith(batch.path + '/')) {
				const end = row.parent.indexOf('/', batch.path.length + 1);
				const scope = end < 0 ? row.parent : row.parent.slice(0, end);
				if (batch.completed.has(scope)) continue;
			}
			const slot = position(row.path, row.parent);
			if (this.#saved.has(slot)) throw new ExecutionError('replay_conflict');
			this.#saved.set(slot, row);
			this.record(row);
		}
	}
	/** Count newly registered steps too. A branch can open and finish in a single turn. */
	record(entry: Pick<SavedStep, 'type'> & { parent?: string | null }): void {
		if (entry.parent == null) return;
		this.#counts.set(entry.parent, (this.#counts.get(entry.parent) ?? 0) + 1);
		if (entry.type === 'defer') this.#cleanups.add(entry.parent);
	}
	visit(intent: IntentType): SavedStep | undefined {
		const slot = position(intent.path, intent.parent);
		const row = this.#saved.get(slot);
		if (!row) {
			this.record(intent);
			return;
		}
		if (row.path !== intent.path || row.type !== intent.type || row.fingerprint !== intent.fingerprint) {
			throw new ExecutionError('replay_conflict');
		}
		this.#saved.delete(slot);
		return row;
	}
	verify(parent: string, count: number): void {
		if ((this.#counts.get(parent) ?? 0) !== count) throw new ExecutionError('replay_conflict');
	}
	hasCleanup(parent: string): boolean {
		return this.#cleanups.has(parent);
	}
	/** A recorded race winner excludes losing scopes from subsequent replay. */
	skip(parent: string): void {
		for (const [slot] of this.#saved) if (slot.startsWith(parent + '/')) this.#saved.delete(slot);
	}
	stage(intent: IntentType): void {
		this.#requests.push(intent);
	}
	/** A losing race branch can no longer request work. Only publish requests the final wait needs. */
	requests(pending: readonly string[]): readonly IntentType[] {
		if (this.#saved.size) throw new ExecutionError('replay_conflict');
		const paths = new Set(pending);
		return this.#requests.filter((request) => paths.has(request.path));
	}
}
