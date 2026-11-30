import { assertEvent, assertReporter } from './assert.ts';
import type { Event, MemoryReporter, Reporter } from './types.ts';

/** Create a reporter that copies every record to each destination. */
export function fanout(...reporters: readonly Reporter[]): Reporter {
	for (const reporter of reporters) assertReporter(reporter);
	return Object.freeze({
		/**
		 * Keep ordinary records until this operation emits a trigger-level event.
		 * Flush that operation's retained history before the triggering record so
		 * an error is preceded by its context. Eviction bounds diagnostics only;
		 * the buffer is never the operation's saved result or recovery history.
		 */
		async report(value: Event): Promise<void> {
			const settled = await Promise.allSettled(reporters.map(async (reporter) => await reporter.report(value)));
			const failures = settled.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
			if (failures.length > 0) throw new AggregateError(failures, 'One or more telemetry reporters failed.');
		},
		async flush(): Promise<void> {
			const settled = await Promise.allSettled(reporters.map(async (reporter) => await reporter.flush?.()));
			const failures = settled.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
			if (failures.length > 0) throw new AggregateError(failures, 'One or more telemetry reporters failed to flush.');
		},
	});
}

/** Create a small in-memory reporter for unit tests and deterministic diagnostics. */
export function memory(): MemoryReporter {
	const records: Event[] = [];
	return Object.freeze({
		get records(): readonly Event[] {
			return Object.freeze([...records]);
		},
		report(value: Event): void {
			assertEvent(value);
			records.push(value);
		},
		clear(): void {
			records.length = 0;
		},
	});
}
