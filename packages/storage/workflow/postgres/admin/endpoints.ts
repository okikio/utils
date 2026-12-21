/** Transport contracts for audited run controls. The host supplies the namespace and actor. @module */
import * as endpoint from '@okikio/server/endpoint';
import * as response from '@okikio/http/response';
import * as schema from '@okikio/schema';

const kind = schema.union([schema.literal('activity'), schema.literal('workflow')]);
const definition = {
	kind,
	id: schema.string({ minLength: 1, maxLength: 512 }),
	version: schema.string({ minLength: 1, maxLength: 128 }),
};
const natural = schema.number({ integer: true, minimum: 0 });
const reason = schema.string({ minLength: 1, maxLength: 2048 });

/** A reference without the server-owned namespace. */
const Run = schema.object({
	kind,
	definition: definition.id,
	version: definition.version,
	id: schema.string({ minLength: 1, maxLength: 64 }),
	scope: schema.string({ minLength: 1, maxLength: 256 }),
});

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
} as const;
