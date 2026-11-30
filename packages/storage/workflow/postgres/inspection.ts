/**
 * The schemas and types of workflow inspection results: runs, jobs, attempts, waits, progress, history, queue and hosts.
 *
 * @module
 */
import * as schema from '@okikio/schema';
import { ControlSchema, IdentitySchema, ReferenceSchema, StateSchema } from '@okikio/workflow/execution';
import {
	boolean,
	choice,
	integer,
	items,
	nullable,
	object,
	outcome,
	sequence,
	stored,
	storedText,
	text,
	timestamp,
	uuid,
} from './stored.ts';
/**

 * Independent page size, 25 by default and at most 100. A cursor is bound to its method, reference,

 * and filters.

 */
export const InspectionOptionsSchema: schema.Reader<{ after?: string | undefined; limit: number }, unknown> = schema
	.define((input) => {
		const data = object(input, ['limit', 'after']);
		const limit = data.limit === undefined ? 25 : integer(data.limit, 100);
		if (limit === 0) schema.reject('Inspection limit must be 1..100.');
		return { limit, ...(data.after === undefined ? {} : { after: text(data.after) }) };
	});
/** Callers may omit the default page size and initial cursor. */
export type InspectionOptionsType = Partial<schema.Output<typeof InspectionOptionsSchema>>;
/** Safe run metadata, including durable operator control and continuation-chain membership. */
export const InspectedRunSchema: schema.Reader<
	{
		ref: {
			id: string;
			namespace: string;
			scope: string;
			definition: { kind: 'activity' | 'workflow'; id: string; version: string };
		};
		state:
			| 'failed'
			| 'ready'
			| 'advancing'
			| 'waiting'
			| 'settling'
			| 'blocked'
			| 'completed'
			| 'cancelled'
			| 'continued';
		control: { paused: boolean; revision: number };
		epoch: number;
		generation: number;
		family: string;
		parent: string | null;
		chain: { root: string; index: number; continuedTo: string | null };
		createdAt: string;
		updatedAt: string;
		finishedAt: string | null;
		leaseUntil: string | null;
		host: string | null;
		hostGeneration: number | null;
		outcomeType: 'cancelled' | 'success' | 'failure' | 'fault' | null;
		hasReason: boolean;
		policy: { id: string; version: string };
	},
	unknown
> = schema.define((input) => {
	const data = stored(input, [
		'ref',
		'state',
		'control',
		'epoch',
		'generation',
		'family',
		'parent',
		'chain',
		'createdAt',
		'updatedAt',
		'finishedAt',
		'leaseUntil',
		'host',
		'hostGeneration',
		'outcomeType',
		'hasReason',
		'policy',
	]);
	const chain = stored(data.chain, ['root', 'index', 'continuedTo']);
	const policy = stored(data.policy, ['id', 'version']);
	return {
		ref: ReferenceSchema.parse(data.ref),
		state: StateSchema.parse(data.state),
		control: ControlSchema.parse(data.control),
		epoch: integer(data.epoch),
		generation: integer(data.generation),
		family: uuid(data.family),
		parent: nullable(data.parent, uuid),
		chain: { root: uuid(chain.root), index: integer(chain.index), continuedTo: nullable(chain.continuedTo, uuid) },
		createdAt: timestamp(data.createdAt),
		updatedAt: timestamp(data.updatedAt),
		finishedAt: nullable(data.finishedAt, timestamp),
		leaseUntil: nullable(data.leaseUntil, timestamp),
		host: nullable(data.host, storedText),
		hostGeneration: nullable(data.hostGeneration, integer),
		outcomeType: outcome(data.outcomeType),
		hasReason: boolean(data.hasReason),
		policy: { id: text(policy.id, 256), version: text(policy.version, 128) },
	};
});
/** A run summary contains no admission input, result, policy body, trace baggage, or free-form error. */
export type InspectedRunType = schema.Output<typeof InspectedRunSchema>;
/** Saved activity metadata. A ready job is not necessarily dispatchable on a particular host. */
export const InspectedJobSchema: schema.Reader<{
	id: string;
	operation: string;
	definition: {
		kind: 'activity' | 'workflow';
		id: string;
		version: string;
	};
	state: 'failed' | 'ready' | 'blocked' | 'completed' | 'claimed';
	finalizer: boolean;
	generation: number;
	attempt: number;
	attemptBudget: number;
	availableAt: string;
	deadlineAt: string | null;
	leaseUntil: string | null;
	host: string | null;
	hostGeneration: number | null;
	outcomeType: 'cancelled' | 'success' | 'failure' | 'fault' | null;
}, unknown> = schema.define((input) => {
	const data = stored(input, [
		'id',
		'operation',
		'definition',
		'state',
		'finalizer',
		'generation',
		'attempt',
		'attemptBudget',
		'availableAt',
		'deadlineAt',
		'leaseUntil',
		'host',
		'hostGeneration',
		'outcomeType',
	]);
	return {
		id: uuid(data.id),
		operation: storedText(data.operation),
		definition: IdentitySchema.parse(data.definition),
		state: choice(data.state, ['ready', 'claimed', 'completed', 'failed', 'blocked']),
		finalizer: boolean(data.finalizer),
		generation: integer(data.generation),
		attempt: integer(data.attempt),
		attemptBudget: integer(data.attemptBudget),
		availableAt: timestamp(data.availableAt),
		deadlineAt: nullable(data.deadlineAt, timestamp),
		leaseUntil: nullable(data.leaseUntil, timestamp),
		host: nullable(data.host, storedText),
		hostGeneration: nullable(data.hostGeneration, integer),
		outcomeType: outcome(data.outcomeType),
	};
});
/**
 * Metadata totals cover the entire run, independently of the jobs page. History bytes exclude replay
 * payloads.
 */
export const InspectionSchema: schema.Reader<{
	observedAt: string;
	run: InspectedRunType;
	totals: {
		jobs: number;
		readyJobs: number;
		claimedJobs: number;
		waitingInstructions: number;
		attempts: number;
		progress: number;
		historyEvents: number;
		historyBytes: number;
	};
	jobs: schema.Output<typeof InspectedJobSchema>[];
	next: string | null;
}, unknown> = schema.define((input) => {
	const data = stored(input, ['observedAt', 'run', 'totals', 'jobs', 'next']);
	const totals = stored(data.totals, [
		'jobs',
		'readyJobs',
		'claimedJobs',
		'waitingInstructions',
		'attempts',
		'progress',
		'historyEvents',
		'historyBytes',
	]);
	return {
		observedAt: timestamp(data.observedAt),
		run: InspectedRunSchema.parse(data.run),
		totals: {
			jobs: integer(totals.jobs),
			readyJobs: integer(totals.readyJobs),
			claimedJobs: integer(totals.claimedJobs),
			waitingInstructions: integer(totals.waitingInstructions),
			attempts: integer(totals.attempts),
			progress: integer(totals.progress),
			historyEvents: integer(totals.historyEvents),
			historyBytes: integer(totals.historyBytes),
		},
		jobs: items(data.jobs, InspectedJobSchema.parse),
		next: nullable(data.next, text),
	};
});
/** One consistent run snapshot plus a bounded page of jobs. */
export type InspectionType = schema.Output<typeof InspectionSchema>;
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
/** Scope is mandatory. The application must authorize it before calling the inspector. */
export const QueueOptionsSchema: schema.Reader<{
	after?: string | undefined;
	limit: number;
	scope: string;
	states:
		('failed' | 'ready' | 'advancing' | 'waiting' | 'settling' | 'blocked' | 'completed' | 'cancelled' | 'continued')[];
}, unknown> = schema.define((input) => {
	const data = object(input, ['scope', 'states', 'limit', 'after']);
	const states = data.states === undefined ? ['ready', 'advancing', 'waiting', 'settling', 'blocked'] : data.states;
	if (!Array.isArray(states) || states.length < 1 || states.length > 9) {
		schema.reject('Expected 1..9 queue states.');
	}
	return {
		scope: text(data.scope, 256),
		states: [...new Set(states.map(StateSchema.parse))].sort(),
		...InspectionOptionsSchema.parse({
			...(data.limit === undefined ? {} : { limit: data.limit }),
			...(data.after === undefined ? {} : { after: data.after }),
		}),
	};
});
/** Omitted states select unfinished runs; pages are ordered by acceptance time and ID. */
export type QueueOptions =
	& Pick<schema.Output<typeof QueueOptionsSchema>, 'scope'>
	& Partial<Omit<schema.Output<typeof QueueOptionsSchema>, 'scope'>>;
/**
 * Counts describe the selected scope and states. dueJobs means time-due, not placement- or capacity-admitted.
 * oldestRunAt is the earliest acceptance time among selected runs. oldestDueAt is the earliest availability time
 * among their ready, time-due jobs; paused runs remain in these counts. Subtract either from observedAt for age.
 */
export const QueueSchema: schema.Reader<{
	observedAt: string;
	scope: string;
	totals: {
		runs: number;
		paused: number;
		dueJobs: number;
		oldestRunAt: string | null;
		oldestDueAt: string | null;
	};
	items: InspectedRunType[];
	next: string | null;
}, unknown> = schema.define((input) => {
	const data = stored(input, ['observedAt', 'scope', 'totals', 'items', 'next']);
	const totals = stored(data.totals, ['runs', 'paused', 'dueJobs', 'oldestRunAt', 'oldestDueAt']);
	return {
		observedAt: timestamp(data.observedAt),
		scope: text(data.scope, 256),
		totals: {
			runs: integer(totals.runs),
			paused: integer(totals.paused),
			dueJobs: integer(totals.dueJobs),
			oldestRunAt: nullable(totals.oldestRunAt, timestamp),
			oldestDueAt: nullable(totals.oldestDueAt, timestamp),
		},
		items: items(data.items, InspectedRunSchema.parse),
		next: nullable(data.next, text),
	};
});
/** Queue ages can be derived from observedAt minus the explicit oldest timestamps. */
export type InspectedQueueType = schema.Output<typeof QueueSchema>;
/**
 * Namespace-wide host capacity. Applications should expose this only to namespace operators.
 * Each limit is registered capacity; active counts unexpired claims for the current host generation.
 * expired counts claims awaiting recovery. free subtracts active claims from the limit and is zero when draining
 * or expired. These are database admission counts, not measured threads, CPU availability, or placement guarantees.
 */
export const HostsSchema: schema.Reader<{
	observedAt: string;
	items: {
		id: string;
		generation: number;
		engine: string;
		definitions: number;
		draining: boolean;
		live: boolean;
		leaseUntil: string;
		activations: {
			limit: number;
			active: number;
			free: number;
			expired: number;
		};
		activities: {
			limit: number;
			active: number;
			free: number;
			expired: number;
		};
	}[];
	next: string | null;
}, unknown> = schema.define((input) => {
	const data = stored(input, ['observedAt', 'items', 'next']);
	return {
		observedAt: timestamp(data.observedAt),
		items: items(data.items, (input) => {
			const row = stored(input, [
				'id',
				'generation',
				'engine',
				'definitions',
				'draining',
				'live',
				'leaseUntil',
				'activations',
				'activities',
			]);
			const capacity = (input: unknown) => {
				const data = stored(input, ['limit', 'active', 'free', 'expired']);
				return {
					limit: integer(data.limit),
					active: integer(data.active),
					free: integer(data.free),
					expired: integer(data.expired),
				};
			};
			return {
				id: storedText(row.id),
				generation: integer(row.generation),
				engine: storedText(row.engine),
				definitions: integer(row.definitions),
				draining: boolean(row.draining),
				live: boolean(row.live),
				leaseUntil: timestamp(row.leaseUntil),
				activations: capacity(row.activations),
				activities: capacity(row.activities),
			};
		}),
		next: nullable(data.next, text),
	};
});
/** Capacity counts only claims matching the host's current generation. */
export type InspectedHostsType = schema.Output<typeof HostsSchema>;
