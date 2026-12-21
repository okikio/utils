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

export const RunControlBodySchema = schema.object({
	ref: Run,
	reason,
	revision: schema.optional(natural),
	job: schema.optional(schema.string({ minLength: 1, maxLength: 64 })),
	band: schema.optional(schema.number({ integer: true, minimum: 1, maximum: 5 })),
});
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

export const RunControlSchema = schema.object({ paused: schema.boolean(), revision: natural });
export const CancellationSchema = schema.object({
	matched: natural,
	cancelled: natural,
	late: natural,
	more: schema.boolean(),
});

/** The new revision a caller must use when changing the run again. */
export const RunControl = response.ok(RunControlSchema, {
	id: 'workflow.control.run',
	description: 'Current pause state and revision.',
});

/** Distinguish requests that matched, cancelled, and reached an already-ended run. */
export const Cancellation = response.ok(CancellationSchema, {
	id: 'workflow.control.cancelled',
	description: 'Result of applying or previewing the cancellation filter.',
});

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
export const ScopeControlBodySchema = schema.object({
	scope: schema.string({ maxLength: 256 }),
	policy: schema.optional(schema.object({
		...limits,
		weight: schema.optional(schema.number({ integer: true, minimum: 1, maximum: 1_000_000 })),
		topBand: schema.optional(Band),
	})),
	...audit,
});
export const KeyControlBodySchema = schema.object({
	key: schema.string({ minLength: 1, maxLength: 256 }),
	policy: schema.optional(schema.object(limits)),
	...audit,
});
export const DrainControlBodySchema = schema.object({ id: schema.string({ minLength: 1, maxLength: 256 }), reason });
export const PromoteBodySchema = schema.object({
	ref: Run,
	...audit,
	job: schema.string({ minLength: 1, maxLength: 64 }),
	band: Band,
});
export const RevisionSchema = schema.object({ revision: natural });
export const DrainResultSchema = schema.object({ generation: natural });
export const RerunResultSchema = schema.object({
	id: schema.string(),
	scope: schema.string(),
	namespace: schema.string(),
	definition: schema.object(definition),
});
export const PromotionSchema = schema.object({ leaf: schema.string() });
export const ExplainQuerySchema = schema.object({ ...runFields, job: schema.string({ minLength: 1, maxLength: 64 }) });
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
const explanation = response.ok(ExplanationSchema, {
	id: 'workflow.run.explanation',
	description: 'Claim checks in evaluation order.',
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

/** The reason a job is waiting, from the inspector's saved snapshot. */
export const explain = endpoint.get({
	id: 'workflow.runs.explain',
	path: '/runs/explain',
	query: ExplainQuerySchema,
	responses: [explanation],
});
