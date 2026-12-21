/** Transport contracts for audited run controls. The host supplies the namespace and actor. @module */
import * as endpoint from '@okikio/server/endpoint';
import * as response from '@okikio/http/response';
import * as schema from '@okikio/schema';
import { checks } from '../inspect/schemas.ts';

const kind = schema.union([schema.literal('activity'), schema.literal('workflow')]);
const definition = {
	kind,
	id: schema.string({ minLength: 1, maxLength: 512 }),
	version: schema.string({ minLength: 1, maxLength: 128 }),
};
const natural = schema.number({ integer: true, minimum: 0 });
const reason = schema.string({ minLength: 1, maxLength: 2048 });

/** A reference without the server-owned namespace. */
const runFields = {
	kind,
	definition: definition.id,
	version: definition.version,
	id: schema.string({ minLength: 1, maxLength: 64 }),
	scope: schema.string({ minLength: 1, maxLength: 256 }),
};
const Run = schema.object(runFields);

/** Run reference, audit reason, and optional revision for a run control. */
export const RunControlBodySchema = schema.object({
	ref: Run,
	reason,
	revision: schema.optional(natural),
	job: schema.optional(schema.string({ minLength: 1, maxLength: 64 })),
	band: schema.optional(schema.number({ integer: true, minimum: 1, maximum: 5 })),
});
/** Bounded cancellation filter and audit reason. Use dryRun to preview matches. */
export const CancelControlBodySchema = schema.object({
	filter: schema.object({
		scope: schema.string({ maxLength: 256 }),
		states: schema.optional(schema.array(schema.oneOf(['ready', 'advancing', 'waiting', 'blocked']))),
		definition: schema.optional(schema.object(definition)),
		before: schema.optional(schema.string()),
	}),
	limit: natural,
	dryRun: schema.optional(schema.boolean()),
	reason,
});

/** Current pause state and revision after the control succeeds. */
export const RunControlSchema = schema.object({ paused: schema.boolean(), revision: natural });
/** Counts for a cancellation or preview. More indicates additional matches beyond the limit. */
export const CancellationSchema = schema.object({
	matched: natural,
	cancelled: natural,
	late: natural,
	more: schema.boolean(),
});

/** The new revision a caller must use when changing the run again. */
const RunControl = response.ok(
	RunControlSchema,
	{
		id: 'workflow.control.run',
		description: 'Current pause state and revision.',
	},
);

/** Distinguish requests that matched, cancelled, and reached an already-ended run. */
const Cancellation = response.ok(
	CancellationSchema,
	{
		id: 'workflow.control.cancelled',
		description: 'Result of applying or previewing the cancellation filter.',
	},
);

const Band = schema.union([
	schema.literal(1),
	schema.literal(2),
	schema.literal(3),
	schema.literal(4),
	schema.literal(5),
]);
const limits = {
	maxActive: schema.optional(natural),
	rate: schema.optional(schema.object({
		perSecond: schema.number({ exclusiveMinimum: 0 }),
		burst: schema.number({ integer: true, minimum: 1 }),
	})),
	paused: schema.optional(schema.boolean()),
};
const audit = { reason, revision: schema.optional(natural) };
/** New policy for one scope. Omit policy to clear the current policy. */
export const ScopeControlBodySchema = schema.object({
	scope: schema.string({ maxLength: 256 }),
	policy: schema.optional(schema.object({
		...limits,
		weight: schema.optional(schema.number({ integer: true, minimum: 1, maximum: 1_000_000 })),
		topBand: schema.optional(Band),
	})),
	...audit,
});
/** New policy for a shared constraint key. Omit policy to clear it. */
export const KeyControlBodySchema = schema.object({
	key: schema.string({ minLength: 1, maxLength: 256 }),
	policy: schema.optional(schema.object(limits)),
	...audit,
});
/** Worker ID to remove from admission and the reason for doing so. */
export const DrainControlBodySchema = schema.object({ id: schema.string({ minLength: 1, maxLength: 256 }), reason });
/** Run and queued job to move, with the target priority band and audit reason. */
export const PromoteBodySchema = schema.object({
	ref: Run,
	...audit,
	job: schema.string({ minLength: 1, maxLength: 64 }),
	band: Band,
});
/** Revision returned after a policy is written. */
export const RevisionSchema = schema.object({ revision: natural });
/** Worker generation that no longer accepts new work. */
export const DrainResultSchema = schema.object({ generation: natural });
/** Reference to the replacement run created by rerun. */
export const RerunResultSchema = schema.object({
	id: schema.string(),
	scope: schema.string(),
	namespace: schema.string(),
	definition: schema.object(definition),
});
/** Queue leaf that now contains the promoted job. */
export const PromotionSchema = schema.object({ leaf: schema.string() });
/** Run reference and job ID accepted by the claim explanation route. */
export const ExplainQuerySchema = schema.object({ ...runFields, job: schema.string({ minLength: 1, maxLength: 64 }) });
/** Snapshot of the checks that determined if a worker could claim the job. */
export const ExplanationSchema = schema.object({
	observedAt: schema.string(),
	job: schema.string(),
	state: schema.oneOf(['ready', 'claimed', 'completed', 'failed', 'blocked']),
	leaf: schema.nullable(schema.string()),
	checks: schema.array(schema.object({
		check: schema.oneOf(checks),
		passed: schema.boolean(),
		detail: schema.string(),
		nextAt: schema.nullable(schema.string()),
	})),
});

const revision = response.ok(RevisionSchema, {
	id: 'workflow.policy.revision',
	description: 'Revision of the saved policy.',
});
const drained = response.ok(DrainResultSchema, {
	id: 'workflow.host.drained',
	description: 'Worker generation removed from admission.',
});
const rerun = response.ok(RerunResultSchema, {
	id: 'workflow.run.rerun',
	description: 'Reference to the newly admitted run.',
});
const promoted = response.ok(PromotionSchema, {
	id: 'workflow.run.promoted',
	description: 'Queue leaf the job now belongs to.',
});
/** Input and success contracts shared by the Fetch adapter, clients and OpenAPI. */
export const controls = {
	pause: endpoint.post({
		id: 'workflow.runs.pause',
		path: '/runs/pause',
		json: RunControlBodySchema,
		responses: [RunControl],
	}),
	resume: endpoint.post({
		id: 'workflow.runs.resume',
		path: '/runs/resume',
		json: RunControlBodySchema,
		responses: [RunControl],
	}),
	cancel: endpoint.post({
		id: 'workflow.runs.cancel',
		path: '/runs/cancel',
		json: CancelControlBodySchema,
		responses: [Cancellation],
	}),
	configureScope: endpoint.post({
		id: 'workflow.scopes.configure',
		path: '/scopes/configure',
		json: ScopeControlBodySchema,
		responses: [revision],
	}),
	configureConstraint: endpoint.post({
		id: 'workflow.constraints.configure',
		path: '/constraints/configure',
		json: KeyControlBodySchema,
		responses: [revision],
	}),
	drain: endpoint.post({
		id: 'workflow.hosts.drain',
		path: '/hosts/drain',
		json: DrainControlBodySchema,
		responses: [drained],
	}),
	rerun: endpoint.post({
		id: 'workflow.runs.rerun',
		path: '/runs/rerun',
		json: RunControlBodySchema,
		responses: [rerun],
	}),
	promote: endpoint.post({
		id: 'workflow.runs.promote',
		path: '/runs/promote',
		json: PromoteBodySchema,
		responses: [promoted],
	}),
} as const;
