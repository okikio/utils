import * as schema from '@okikio/schema';
import { ControlSchema, StateSchema } from '@okikio/workflow/execution';
import {
	boolean,
	choice,
	integer,
	items,
	nullable,
	outcome,
	sequence,
	stored,
	storedText,
	text,
	timestamp,
	uuid,
} from './stored.ts';

/**
 * Persisted attempt times and disposition, with no saved result or exception body.
 * elapsedMs measures from startedAt to endedAt, or to observedAt while unfinished, rounded down to milliseconds.
 * An abandoned attempt can remain without an endedAt in historical records; its elapsed time is then an upper bound.
 */
export const AttemptsSchema: schema.Reader<{
	observedAt: string;
	items: {
		job: string;
		operation: string;
		generation: number;
		attempt: number;
		state: 'cancelled' | 'success' | 'failure' | 'fault' | 'started' | 'abandoned';
		startedAt: string;
		endedAt: string | null;
		elapsedMs: number;
		outcomeType: 'cancelled' | 'success' | 'failure' | 'fault' | null;
	}[];
	next: string | null;
}, unknown> = schema.define((input) => {
	const data = stored(input, ['observedAt', 'items', 'next']);
	return {
		observedAt: timestamp(data.observedAt),
		items: items(data.items, (input) => {
			const row = stored(input, [
				'job',
				'operation',
				'generation',
				'attempt',
				'state',
				'startedAt',
				'endedAt',
				'elapsedMs',
				'outcomeType',
			]);
			return {
				job: uuid(row.job),
				operation: storedText(row.operation),
				generation: integer(row.generation),
				attempt: integer(row.attempt),
				state: choice(row.state, ['started', 'success', 'failure', 'fault', 'cancelled', 'abandoned']),
				startedAt: timestamp(row.startedAt),
				endedAt: nullable(row.endedAt, timestamp),
				elapsedMs: integer(row.elapsedMs),
				outcomeType: outcome(row.outcomeType),
			};
		}),
		next: nullable(data.next, text),
	};
});
/** Attempts are ordered by job ID and generation, not by wall-clock start time. */
export type InspectedAttemptsType = schema.Output<typeof AttemptsSchema>;
/** Saved durable waits. Event values and event correlation keys are deliberately omitted. */
export const WaitsSchema: schema.Reader<{
	observedAt: string;
	items: {
		operation: string;
		type: 'sleep' | 'sleep-until' | 'wait-event' | 'child-workflow';
		dueAt: string | null;
		child: string | null;
		event: string | null;
		resolved: boolean;
		outcomeType: 'cancelled' | 'success' | 'failure' | 'fault' | null;
	}[];
	next: string | null;
}, unknown> = schema.define((input) => {
	const data = stored(input, ['observedAt', 'items', 'next']);
	return {
		observedAt: timestamp(data.observedAt),
		items: items(data.items, (input) => {
			const row = stored(input, ['operation', 'type', 'dueAt', 'child', 'event', 'resolved', 'outcomeType']);
			return {
				operation: storedText(row.operation),
				type: choice(row.type, ['sleep', 'sleep-until', 'wait-event', 'child-workflow']),
				dueAt: nullable(row.dueAt, timestamp),
				child: nullable(row.child, uuid),
				event: nullable(row.event, storedText),
				resolved: boolean(row.resolved),
				outcomeType: outcome(row.outcomeType),
			};
		}),
		next: nullable(data.next, text),
	};
});
/** Saved wait state includes resolved waits until the run's retained data is pruned. */
export type InspectedWaitsType = schema.Output<typeof WaitsSchema>;
/** Latest accepted progress metadata per job and effect. This is not a replayable progress event stream. */
export const ProgressSchema: schema.Reader<{
	observedAt: string;
	items: {
		job: string;
		operation: string;
		effect: string;
		generation: number;
		attempt: number;
		sequence: number;
		revision: string;
		reportedAt: string;
		bytes: number;
	}[];
	next: string | null;
}, unknown> = schema.define((input) => {
	const data = stored(input, ['observedAt', 'items', 'next']);
	return {
		observedAt: timestamp(data.observedAt),
		items: items(data.items, (input) => {
			const row = stored(input, [
				'job',
				'operation',
				'effect',
				'generation',
				'attempt',
				'sequence',
				'revision',
				'reportedAt',
				'bytes',
			]);
			return {
				job: uuid(row.job),
				operation: storedText(row.operation),
				effect: storedText(row.effect),
				generation: integer(row.generation),
				attempt: integer(row.attempt),
				sequence: integer(row.sequence),
				revision: uuid(row.revision),
				reportedAt: timestamp(row.reportedAt),
				bytes: integer(row.bytes),
			};
		}),
		next: nullable(data.next, text),
	};
});
/**
 * Times and revision identities let an operator measure freshness without reading application progress
 * payloads.
 */
export type InspectedProgressType = schema.Output<typeof ProgressSchema>;
/**
 * Durable lifecycle transitions. Sequences are commit ordered within one run under the adapter's owning-run lock.
 * availableFrom and through describe the retained sequence range at observedAt. bytes sums stored event-row sizes,
 * excluding indexes and replay payloads. hasMore means this snapshot has another page; next is also a durable tail
 * cursor when hasMore is false. Migration baselines do not assert that earlier transitions were recorded.
 */
export const HistorySchema: schema.Reader<{
	observedAt: string;
	coverage: 'empty' | 'created' | 'migration' | 'retained';
	availableFrom: string | null;
	through: string | null;
	events: number;
	bytes: number;
	hasGaps: boolean;
	hasMore: boolean;
	items: {
		sequence: string;
		recordedAt: string;
		kind: 'run' | 'job' | 'baseline' | 'operator';
		job: string | null;
		priorState:
			| 'failed'
			| 'ready'
			| 'advancing'
			| 'waiting'
			| 'settling'
			| 'blocked'
			| 'completed'
			| 'cancelled'
			| 'continued'
			| 'claimed'
			| null;
		state:
			| 'failed'
			| 'ready'
			| 'advancing'
			| 'waiting'
			| 'settling'
			| 'blocked'
			| 'completed'
			| 'cancelled'
			| 'continued'
			| 'claimed';
		control: {
			paused: boolean;
			revision: number;
		};
		epoch: number;
		action: string | null;
		actor: string | null;
		hasReason: boolean;
	}[];
	next: string | null;
}, unknown> = schema.define((input) => {
	const data = stored(input, [
		'observedAt',
		'coverage',
		'availableFrom',
		'through',
		'events',
		'bytes',
		'hasGaps',
		'hasMore',
		'items',
		'next',
	]);
	return {
		observedAt: timestamp(data.observedAt),
		coverage: choice(data.coverage, ['created', 'migration', 'retained', 'empty']),
		availableFrom: nullable(data.availableFrom, sequence),
		through: nullable(data.through, sequence),
		events: integer(data.events),
		bytes: integer(data.bytes),
		hasGaps: boolean(data.hasGaps),
		hasMore: boolean(data.hasMore),
		items: items(data.items, (input) => {
			const row = stored(input, [
				'sequence',
				'recordedAt',
				'kind',
				'job',
				'priorState',
				'state',
				'control',
				'epoch',
				'action',
				'actor',
				'hasReason',
			]);
			const kind = choice(row.kind, ['baseline', 'run', 'job', 'operator']);
			const state = (input: unknown) =>
				kind === 'job'
					? choice(input, ['ready', 'claimed', 'completed', 'failed', 'blocked'])
					: StateSchema.parse(input);
			return {
				sequence: sequence(row.sequence),
				recordedAt: timestamp(row.recordedAt),
				kind,
				job: nullable(row.job, uuid),
				priorState: nullable(row.priorState, state),
				state: state(row.state),
				control: ControlSchema.parse(row.control),
				epoch: integer(row.epoch),
				action: nullable(row.action, storedText),
				actor: nullable(row.actor, storedText),
				hasReason: boolean(row.hasReason),
			};
		}),
		next: nullable(data.next, text),
	};
});
/** Lifecycle metadata has its own storage cost; it is not charged to the replay historyBytes policy limit. */
export type InspectedHistoryType = schema.Output<typeof HistorySchema>;
