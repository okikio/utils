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
export {
	AttemptsSchema,
	HistorySchema,
	type InspectedAttemptsType,
	type InspectedHistoryType,
	type InspectedProgressType,
	type InspectedWaitsType,
	ProgressSchema,
	WaitsSchema,
} from './history-schema.ts';
