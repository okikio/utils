import type { Event, Level, Reporter } from './types.ts';

/** Telemetry levels in increasing severity. @internal */
export const LEVELS = Object.freeze(['trace', 'debug', 'info', 'warning', 'error', 'fatal'] as const);

/** Buffer key used when an event has no context. @internal */
export const FALLBACK_BUFFER_KEY = '__telemetry__';

const EVENT_NAME = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;

/** Rank of each level, for threshold checks. @internal */

export const LEVEL_RANK = Object.freeze(
	Object.fromEntries(LEVELS.map((level, index) => [level, index])) as Record<Level, number>,
);

/** Reject unsupported severities before adapter selection. @internal */
export function assertLevel(level: string): asserts level is Level {
	if (!Object.hasOwn(LEVEL_RANK, level)) throw new TypeError(`Invalid telemetry level ${JSON.stringify(level)}.`);
}

/** Reject malformed reporter objects at composition sites. @internal */
export function assertReporter(reporter: Reporter): void {
	if (reporter === null || typeof reporter !== 'object' || typeof reporter.report !== 'function') {
		throw new TypeError('Telemetry reporter must provide report(event).');
	}
}

/** Reject malformed event objects accepted by reporter wrappers. @internal */
export function assertEvent(value: Event): void {
	if (value === null || typeof value !== 'object' || value.kind !== 'telemetry-event') {
		throw new TypeError('Telemetry reporter requires an event.');
	}
	assertEventName(value.name);
	assertLevel(value.level);
}

/** Reject malformed event names before they become stable diagnostic keys. @internal */
export function assertEventName(name: string): void {
	if (typeof name !== 'string' || !EVENT_NAME.test(name)) {
		throw new TypeError(`Invalid telemetry event name ${JSON.stringify(name)}.`);
	}
}
