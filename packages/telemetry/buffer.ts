import { FALLBACK_BUFFER_KEY } from './assert.ts';
import { assertEvent, assertLevel, assertReporter, LEVEL_RANK } from './assert.ts';
import type { BufferedReporter, BufferOptions, Event, Reporter } from './types.ts';

/**
 * Retain low-severity history per correlation key and flush it when a failure arrives.
 *
 * The wrapper is intentionally backend-neutral. A host can call `discard(key)`
 * after successful completion and `flush(key)` when a warning or domain-specific
 * condition should reveal the preceding history.
 */
/** One ordered retained record. Identity stays distinct when a caller reports the same Event twice. */
export interface Retained {
	readonly key: string;
	readonly value: Event;
}

/** Retain bounded FIFO failure history. Both global limits are required; dropped history is counted by stats(). */
export function buffer(target: Reporter, options: BufferOptions): BufferedReporter {
	assertReporter(target);
	const limit = (value: number, name: string): number => {
		if (!Number.isSafeInteger(value) || value < 0) {
			throw new TypeError(`Telemetry ${name} must be a non-negative safe integer.`);
		}
		return value;
	};
	const capacity = limit(options.capacity ?? 64, 'capacity');
	const maximumKeys = limit(options.maximumKeys, 'maximumKeys');
	const maximumRecords = limit(options.maximumRecords, 'maximumRecords');
	const trigger = options.trigger ?? 'error';
	assertLevel(trigger);
	if (options.key !== undefined && typeof options.key !== 'function') {
		throw new TypeError('Telemetry buffer key must be a function.');
	}
	const keyOf = options.key ?? defaultBufferKey;
	/** Both indexes own the same tokens. Removing a token releases both references before any await. */
	const buffers = new Map<string, Set<Retained>>();
	const ordered = new Set<Retained>();
	let dropped = 0;
	const remove = (entry: Retained): void => {
		ordered.delete(entry);
		const retained = buffers.get(entry.key)!;
		retained.delete(entry);
		if (retained.size === 0) buffers.delete(entry.key);
	};
	const evict = (entry: Retained): void => {
		remove(entry);
		dropped++;
	};
	const discard = (key?: string): void => {
		if (key === undefined) {
			buffers.clear();
			ordered.clear();
			return;
		}
		for (const entry of buffers.get(key) ?? []) remove(entry);
	};
	/** Detach this history before delivery, so reentrant reports belong to a new buffer rather than this flush. */
	const flushKey = async (key: string): Promise<void> => {
		const retained = [...(buffers.get(key) ?? [])];
		discard(key);
		for (const entry of retained) await target.report(entry.value);
	};
	return Object.freeze({
		get keys(): readonly string[] {
			return Object.freeze([...buffers.keys()]);
		},
		stats: () => Object.freeze({ keys: buffers.size, records: ordered.size, dropped }),
		async report(value: Event): Promise<void> {
			assertEvent(value);
			const key = keyOf(value);
			if (typeof key !== 'string' || key.length === 0) {
				throw new TypeError('Telemetry buffer key must be a non-empty string.');
			}
			if (LEVEL_RANK[value.level] >= LEVEL_RANK[trigger]) {
				await flushKey(key);
				await target.report(value);
				return;
			}
			if (capacity === 0 || maximumKeys === 0 || maximumRecords === 0) {
				dropped++;
				return;
			}
			if (!buffers.has(key) && buffers.size >= maximumKeys) {
				// FIFO key eviction discards all history of the oldest retained correlation.
				const oldest = buffers.values().next().value!;
				for (const entry of oldest) evict(entry);
			}
			const retained = buffers.get(key);
			if (retained !== undefined && retained.size >= capacity) evict(retained.values().next().value!);
			if (ordered.size >= maximumRecords) evict(ordered.values().next().value!);
			const entry = Object.freeze({ key, value });
			const group = buffers.get(key) ?? new Set<Retained>();
			group.add(entry);
			buffers.set(key, group);
			ordered.add(entry);
		},
		async flush(key?: string): Promise<void> {
			for (const candidate of key === undefined ? [...buffers.keys()] : [key]) await flushKey(candidate);
			await target.flush?.();
		},
		discard,
	});
}

/** Derive a stable buffer key from the strongest available correlation identity. @internal */
export function defaultBufferKey(value: Event): string {
	for (const field of ['trace_id', 'request_id', 'operation_id', 'workflow_id', 'item_id']) {
		const candidate = value.fields[field];
		if (typeof candidate === 'string' && candidate.length > 0) return candidate;
	}
	return FALLBACK_BUFFER_KEY;
}
