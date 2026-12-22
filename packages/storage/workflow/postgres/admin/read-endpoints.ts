/** Query and response contracts for the operator's saved views. These declarations do not open a store. @module */
import * as endpoint from '@okikio/server/endpoint';
import * as response from '@okikio/http/response';
import * as schema from '@okikio/schema';
import type { OperatorEndpoint } from './contract.ts';
import type { Inspector } from '../inspect/mod.ts';
import { ExplainQuerySchema, ExplanationSchema } from './endpoints.ts';

const text = schema.string();
const natural = schema.number({ integer: true, minimum: 0 });
const optionalText = schema.optional(schema.string({ minLength: 1 }));
const nullableText = schema.nullable(text);
const nullableNumber = schema.nullable(natural);
const kind = schema.oneOf(['activity', 'workflow']);
const identity = schema.object({ id: text, kind, version: text });
const reference = schema.object({ id: text, namespace: text, scope: text, definition: identity });
const outcome = schema.nullable(schema.oneOf(['cancelled', 'success', 'failure', 'fault']));
const state = schema.oneOf([
	'ready',
	'advancing',
	'waiting',
	'settling',
	'blocked',
	'completed',
	'failed',
	'cancelled',
	'continued',
]);
const jobState = schema.oneOf(['ready', 'claimed', 'completed', 'failed', 'blocked']);
const cursor = { limit: schema.optional(schema.string({ pattern: /^\d+$/u })), after: optionalText };
const snapshot = { observedAt: text, next: nullableText };
const limit = {
	maxActive: nullableNumber,
	rate: schema.nullable(schema.object({ perSecond: schema.number(), burst: natural })),
	paused: schema.boolean(),
	revision: natural,
	nextStartAt: nullableText,
	claimed: natural,
};
const slots = schema.object({ limit: natural, active: natural, free: natural, expired: natural });
const control = schema.object({ paused: schema.boolean(), revision: natural });
const run = schema.object({
	ref: reference,
	state,
	control,
	epoch: natural,
	generation: natural,
	family: text,
	parent: nullableText,
	chain: schema.object({ root: text, index: natural, continuedTo: nullableText }),
	createdAt: text,
	updatedAt: text,
	finishedAt: nullableText,
	leaseUntil: nullableText,
	host: nullableText,
	hostGeneration: nullableNumber,
	outcomeType: outcome,
	hasReason: schema.boolean(),
	policy: schema.object({ id: text, version: text }),
});
const job = schema.object({
	id: text,
	operation: text,
	definition: identity,
	state: jobState,
	finalizer: schema.boolean(),
	generation: natural,
	attempt: natural,
	attemptBudget: natural,
	availableAt: text,
	deadlineAt: nullableText,
	leaseUntil: nullableText,
	host: nullableText,
	hostGeneration: nullableNumber,
	outcomeType: outcome,
});

/** URL query fields before the adapter parses defaults, limits, and timestamps. */
export const Query = {
	scopes: schema.object({ ...cursor, prefix: schema.optional(text) }),
	page: schema.object(cursor),
	queue: schema.object({ ...cursor, scope: schema.string({ minLength: 1 }), states: optionalText }),
	dispatches: schema.object({ ...cursor, scope: schema.optional(text), from: text, to: text }),
	inspect: schema.object({ id: text, scope: text, kind, definition: text, version: text, job: optionalText }),
} as const;

/** JSON snapshots returned by the operator read routes. */
export const View = {
	scopes: schema.object({
		...snapshot,
		items: schema.array(schema.object({
			...limit,
			path: text,
			weight: natural,
			topBand: nullableNumber,
			ready: natural,
		})),
	}),
	constraints: schema.object({ ...snapshot, items: schema.array(schema.object({ ...limit, key: text })) }),
	capacity: schema.object({
		...snapshot,
		items: schema.array(schema.object({
			owner: text,
			dimension: text,
			units: natural,
			held: natural,
			free: natural,
		})),
	}),
	hosts: schema.object({
		...snapshot,
		items: schema.array(schema.object({
			id: text,
			engine: text,
			generation: natural,
			definitions: natural,
			draining: schema.boolean(),
			live: schema.boolean(),
			leaseUntil: text,
			activations: slots,
			activities: slots,
		})),
	}),
	queue: schema.object({
		...snapshot,
		scope: text,
		items: schema.array(run),
		totals: schema.object({
			runs: natural,
			paused: natural,
			dueJobs: natural,
			oldestRunAt: nullableText,
			oldestDueAt: nullableText,
		}),
	}),
	dispatches: schema.object({
		...snapshot,
		scope: text,
		items: schema.array(schema.object({
			minute: text,
			dispatched: natural,
			cost: natural,
			waitMs: schema.object({ total: natural, max: natural }),
		})),
	}),
	inspect: schema.object({
		...snapshot,
		run,
		jobs: schema.array(job),
		totals: schema.object({
			jobs: natural,
			readyJobs: natural,
			claimedJobs: natural,
			waitingInstructions: natural,
			attempts: natural,
			progress: natural,
			historyEvents: natural,
			historyBytes: natural,
		}),
	}),
} as const;

function read<
	const Path extends string,
	const Q extends schema.Reader<unknown>,
	const V extends schema.Reader<unknown>,
>(
	id: string,
	path: Path,
	query: Q,
	view: V,
	description: string,
) {
	const definition = {
		id: `workflow.${id}`,
		path,
		query,
		responses: [response.ok(view, {
			id: `workflow.${id}.view`,
			description,
		})],
	} as const;
	return endpoint.get<Path, typeof definition>(definition);
}

/** Pagination fields as they arrive in a URL. */
export type Page = { limit?: string | undefined; after?: string | undefined };
/** Run identity supplied as URL fields. */
export type RunQuery = {
	id: string;
	scope: string;
	kind: 'activity' | 'workflow';
	definition: string;
	version: string;
};
/** An operator read with a view returned by the inspector. */
export type Get<Path extends string, Input, Operation extends keyof Inspector> = OperatorEndpoint<
	Path,
	'get',
	Input,
	Awaited<ReturnType<Inspector[Operation]>>
>;

/** Read contracts reusable by any host that serves the operator views. */
export const reads: {
	/** Scope policies and live counts. */
	readonly scopes: Get<'/scopes', Page & { prefix?: string | undefined }, 'scopes'>;
	/** Constraint keys and live claims. */
	readonly constraints: Get<'/constraints', Page, 'constraints'>;
	/** Capacity units per owner. */
	readonly capacity: Get<'/capacity', Page, 'capacity'>;
	/** Registered hosts and claims. */
	readonly hosts: Get<'/hosts', Page, 'hosts'>;
	/** Runs in a selected scope. */
	readonly queue: Get<'/queue', Page & { scope: string; states?: string | undefined }, 'queue'>;
	/** Dispatch counts per minute. */
	readonly dispatches: Get<
		'/dispatches',
		Page & { scope?: string | undefined; from: string; to: string },
		'dispatches'
	>;
	/** Saved run and activity job metadata. */
	readonly inspect: Get<'/runs/inspect', RunQuery & { job?: string | undefined }, 'inspect'>;
	/** Claim checks in evaluation order. */
	readonly explain: Get<'/runs/explain', RunQuery & { job: string }, 'explain'>;
} = {
	scopes: read('scopes', '/scopes', Query.scopes, View.scopes, 'Scope policies and live counts.'),
	constraints: read('constraints', '/constraints', Query.page, View.constraints, 'Constraint keys and live claims.'),
	capacity: read('capacity', '/capacity', Query.page, View.capacity, 'Capacity units per owner.'),
	hosts: read('hosts', '/hosts', Query.page, View.hosts, 'Registered hosts and their claims.'),
	queue: read('queue', '/queue', Query.queue, View.queue, 'Runs of one scope.'),
	dispatches: read('dispatches', '/dispatches', Query.dispatches, View.dispatches, 'Claims per minute of a scope.'),
	inspect: read('runs.inspect', '/runs/inspect', Query.inspect, View.inspect, 'One run and its jobs.'),
	explain: read(
		'runs.explain',
		'/runs/explain',
		ExplainQuerySchema,
		ExplanationSchema,
		'Claim checks in evaluation order.',
	),
} as const;
