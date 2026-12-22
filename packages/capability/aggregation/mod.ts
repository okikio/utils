/**
 * Calculate reports using existing query fields and explicitly owned local state.
 * Definitions perform no I/O. evaluate() scans records once, while accumulate()
 * supports local arithmetic and mergeable intermediate states. Neither API owns
 * persistence, delivery receipts, tenant authority or observation deduplication.
 * @module
 */
export { define } from './definition.ts';
export {
	average,
	count,
	distinct,
	frequency,
	histogram,
	last,
	max,
	min,
	percentile,
	sum,
	weightedAverage,
} from './measure.ts';
export { accumulate } from './reduce.ts';
export { evaluate } from './evaluate.ts';
export { calendar, fixed, sliding } from './window.ts';
export type * from './types.ts';
export { funnel, retention, sessions, transitions } from './sequence.ts';
export type {
	EventType,
	FunnelStepType,
	RetentionPeriodType,
	SequenceCoverageType,
	SequenceOptions,
	SessionType,
	TransitionType,
} from './sequence.ts';
