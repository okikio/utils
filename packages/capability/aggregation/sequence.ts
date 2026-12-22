/** Reports over timestamped events produced by an application. @module */
import { type DurationInput, elapsed } from '@okikio/duration';

/** A dated event belonging to one subject in the reporting source. */
export interface EventType {
	/** Stable ID such as a customer ID or a workflow run ID. */
	readonly subject: string;
	/** Unix epoch milliseconds. The caller controls the event clock. */
	readonly at: number;
	/** The observed action or state. */
	readonly name: string;
}

/** Limits apply to all events read, including those with incomplete attribution. */
export interface SequenceOptions {
	/** Upper bound on events read and retained. @default 100000 */
	readonly maximumRecords?: number;
}

/** Event counts before grouping by subject. */
export interface SequenceCoverageType {
	/** Number of records read. */
	readonly received: number;
	/** Records with a missing or invalid subject, time, or name. */
	readonly unattributed: number;
}

/** One subject's activity between gaps that exceed the configured duration. */
export interface SessionType {
	/** Subject that produced the events. */
	readonly subject: string;
	/** Time of the first event. */
	readonly start: number;
	/** Time of the last event, which may equal start. */
	readonly end: number;
	/** Number of events in the session. */
	readonly count: number;
}

/** One ordered funnel step and the number of distinct subjects who reached it. */
export interface FunnelStepType {
	/** Name the event must match at this step. */
	readonly name: string;
	/** Distinct subjects who reached this step in order. */
	readonly subjects: number;
}

/** One return period measured from each subject's first entry event. */
export interface RetentionPeriodType {
	/** One-based return period. */
	readonly period: number;
	/** Subjects whose entire period has elapsed by the supplied observation time. */
	readonly eligible: number;
	/** Eligible subjects observed returning at least once during the period. */
	readonly returned: number;
}

/** Count of adjacent state changes across subjects. */
export interface TransitionType {
	/** State observed before the change. */
	readonly from: string;
	/** State observed after the change. */
	readonly to: string;
	/** Number of occurrences across subjects. */
	readonly count: number;
}

/** Bound and sort once per subject. A stable sort keeps equal-time events in source order. */
function collect(source: Iterable<Partial<EventType>>, options: SequenceOptions): {
	readonly subjects: Map<string, EventType[]>;
	readonly coverage: SequenceCoverageType;
} {
	const limit = options.maximumRecords ?? 100_000;
	if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('maximumRecords must be a positive integer.');
	const subjects = new Map<string, EventType[]>();
	let received = 0, unattributed = 0;
	for (const event of source) {
		if (++received > limit) throw new RangeError('Sequence report exceeded maximumRecords.');
		const { subject, at, name } = event;
		if (
			typeof subject !== 'string' || !subject || typeof at !== 'number' || !isTimestamp(at) ||
			typeof name !== 'string' || !name
		) {
			unattributed++;
			continue;
		}
		const events = subjects.get(subject);
		const value = { subject, at, name };
		if (events) events.push(value);
		else subjects.set(subject, [value]);
	}
	for (const events of subjects.values()) events.sort((a, b) => a.at - b.at);
	return { subjects, coverage: { received, unattributed } };
}

function isTimestamp(value: number): boolean {
	return Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;
}

function milliseconds(input: DurationInput): number {
	const length = elapsed(input);
	if (!Number.isSafeInteger(length) || length < 1) throw new RangeError('Expected positive whole milliseconds.');
	return length;
}

/**
 * Divide each subject's events into sessions. An event exactly one gap after the last event stays in the same session.
 *
 * @example
 * ```ts
 * sessions([{ subject: 'reader', name: 'open', at: 0 }, { subject: 'reader', name: 'scroll', at: 30 }], { gap: { milliseconds: 30 } });
 * // periods: [{ subject: 'reader', start: 0, end: 30, count: 2 }]
 * ```
 */
export function sessions(
	source: Iterable<Partial<EventType>>,
	options: SequenceOptions & { readonly gap: DurationInput },
): {
	readonly periods: readonly SessionType[];
	readonly coverage: SequenceCoverageType;
} {
	const gap = milliseconds(options.gap);
	const { subjects, coverage } = collect(source, options);
	const periods: SessionType[] = [];
	for (const [subject, events] of subjects) {
		let start = events[0]!.at, end = start, count = 0;
		for (const event of events) {
			if (event.at - end > gap) {
				periods.push({ subject, start, end, count });
				start = event.at;
				count = 0;
			}
			end = event.at;
			count++;
		}
		periods.push({ subject, start, end, count });
	}
	return { periods, coverage };
}

/**
 * Count distinct subjects reaching each ordered step within an inclusive time limit. Unrelated events may occur
 * between the steps. Separate occurrences are required when the same name appears twice in the funnel.
 */
export function funnel(
	source: Iterable<Partial<EventType>>,
	options: SequenceOptions & {
		readonly steps: readonly string[];
		readonly within: DurationInput;
	},
): {
	readonly steps: readonly FunnelStepType[];
	readonly coverage: SequenceCoverageType;
} {
	const steps = [...options.steps];
	const within = milliseconds(options.within);
	if (!steps.length || steps.length > 64 || steps.some((name) => !name)) {
		throw new RangeError('A funnel requires 1 to 64 named steps.');
	}
	const { subjects, coverage } = collect(source, options);
	const counts = steps.map(() => 0);
	for (const events of subjects.values()) {
		const starts: (number | undefined)[] = steps.map(() => undefined);
		for (const event of events) {
			// Work backwards so one event cannot satisfy two steps. A later qualifying start leaves at least
			// as much time for the next step as an earlier one, so one candidate per prefix suffices.
			for (let step = steps.length - 1; step >= 0; step--) {
				if (steps[step] !== event.name) continue;
				const start = step === 0 ? event.at : starts[step - 1];
				if (start === undefined || event.at - start > within) continue;
				if (starts[step] === undefined) counts[step] = counts[step]! + 1;
				starts[step] = start;
			}
		}
	}
	return { steps: steps.map((name, index) => ({ name, subjects: counts[index]! })), coverage };
}

/**
 * Measure returns after a subject's first entry. Period 1 starts one full interval after entry. Each half-open
 * period only includes subjects whose whole period has elapsed by `through`, so recent entrants are not counted
 * as failures. Supply events from one reporting population with known coverage through that instant.
 */
export function retention(
	source: Iterable<Partial<EventType>>,
	options: SequenceOptions & {
		readonly enter: string;
		readonly return: string;
		readonly every: DurationInput;
		readonly periods: number;
		readonly through: number;
	},
): {
	readonly periods: readonly RetentionPeriodType[];
	readonly coverage: SequenceCoverageType;
} {
	const every = milliseconds(options.every);
	if (
		!options.enter || !options.return || !isTimestamp(options.through) ||
		!Number.isSafeInteger(options.periods) || options.periods < 1 || options.periods > 1024 ||
		!Number.isSafeInteger(every * (options.periods + 1))
	) {
		throw new RangeError('Retention requires named events, a valid through timestamp, and 1 to 1024 bounded periods.');
	}
	const { subjects, coverage } = collect(source, options);
	const eligible = Array.from({ length: options.periods + 1 }, () => 0);
	const returned = eligible.slice();
	for (const events of subjects.values()) {
		const entry = events.find((event) => event.name === options.enter);
		if (entry === undefined) continue;
		const periodAt = (at: number): number => Number((BigInt(at) - BigInt(entry.at)) / BigInt(every));
		const complete = Math.min(options.periods, periodAt(options.through) - 1);
		if (complete < 1) continue;
		// A subject eligible for period N is eligible for every preceding period. Count the endpoint once.
		eligible[complete] = eligible[complete]! + 1;
		let last = 0;
		for (const event of events) {
			if (event.name !== options.return) continue;
			const period = periodAt(event.at);
			if (period <= last) continue;
			if (period > complete) break;
			returned[period] = returned[period]! + 1;
			last = period;
		}
	}
	for (let period = options.periods - 1; period >= 1; period--) {
		eligible[period] = eligible[period]! + eligible[period + 1]!;
	}
	return {
		periods: eligible.slice(1).map((count, index) => ({
			period: index + 1,
			eligible: count,
			returned: returned[index + 1]!,
		})),
		coverage,
	};
}

/** Count each adjacent change of event name for a subject. Repeated observations of the same state add no changes. */
export function transitions(source: Iterable<Partial<EventType>>, options: SequenceOptions = {}): {
	readonly changes: readonly TransitionType[];
	readonly coverage: SequenceCoverageType;
} {
	const { subjects, coverage } = collect(source, options);
	const counts = new Map<string, Map<string, number>>();
	for (const events of subjects.values()) {
		let from = events[0]!.name;
		for (const { name: to } of events) {
			if (from === to) continue;
			let targets = counts.get(from);
			if (!targets) counts.set(from, targets = new Map());
			targets.set(to, (targets.get(to) ?? 0) + 1);
			from = to;
		}
	}
	return {
		changes: [...counts].flatMap(([from, targets]) => [...targets].map(([to, count]) => ({ from, to, count }))),
		coverage,
	};
}
