/** Data saved for accepted background work. Live clients and temporary attempt permission stay in the worker. @module */
import type { WorkflowDurableValue } from './types.ts';
import type { ContractInput, ContractOutput } from '@okikio/schema/codec';
import type { EffectEncoded } from '@okikio/capability/effect';
import * as schema from '@okikio/schema';
import { restore, snapshot, value } from './durable.ts';
import { choice, integer, list, object, text, uuid } from './validation.ts';
import type { ActivityReference, WorkflowReference } from './types.ts';
import { IdentitySchema } from './identity.ts';
import { PolicySchema, type PolicyType } from './policies.ts';

/** Address of one saved run. It contains no code and grants no user permission. */
export const ReferenceSchema: schema.Reader<
	{
		id: string;
		namespace: string;
		scope: string;
		definition: { kind: 'activity' | 'workflow'; id: string; version: string };
	},
	unknown
> = schema.define((input) => {
	const data = object(input, ['id', 'namespace', 'scope', 'definition']);
	return {
		id: uuid(data.id),
		namespace: text(data.namespace, 1, 128),
		scope: text(data.scope, 1, 256),
		definition: IdentitySchema.parse(data.definition),
	};
});
/** A run reference that can travel in an HTTP response or saved application row. */
export type ReferenceType = schema.Output<typeof ReferenceSchema>;
/** Activity and workflow definitions that can be submitted as saved work. */
export type DefinitionType = ActivityReference | WorkflowReference;
/** Result inferred from an explicitly supplied definition. */
export type ValueType<D extends DefinitionType> = ContractOutput<D['result']>;
/** Input inferred from an explicitly supplied definition. */
export type InputType<D extends DefinitionType> = ContractInput<D['input']>;

/** Explicit encoding distinguishes undefined from an absent result. */
export const ValueSchema: schema.Reader<
	{
		kind: 'undefined';
		value?: undefined;
	} | {
		kind: 'value';
		value: WorkflowDurableValue;
	},
	unknown
> = schema.define((input) => {
	const data = object(input, ['kind', 'value']);
	if (data.kind === 'undefined') {
		object(data, ['kind']);
		return { kind: 'undefined' as const };
	}
	if (data.kind !== 'value') schema.reject('Expected an encoded workflow value.');
	return { kind: 'value' as const, value: snapshot(data.value, 'value') };
});
/** Accepted result or bounded failure; raw Errors and causes do not enter storage. */
export const OutcomeSchema: schema.Reader<
	{
		type: 'success';
		value: {
			kind: 'undefined';
			value?: undefined;
		} | {
			kind: 'value';
			value: WorkflowDurableValue;
		};
		id?: undefined;
		data?: undefined;
		message?: undefined;
		code?: undefined;
		reason?: undefined;
	} | {
		type: 'failure';
		id: string;
		data: WorkflowDurableValue;
		message: string;
		value?: undefined;
		code?: undefined;
		reason?: undefined;
	} | {
		type: 'fault';
		code: string;
		message: string;
		value?: undefined;
		id?: undefined;
		data?: undefined;
		reason?: undefined;
	} | {
		type: 'cancelled';
		reason: string;
		value?: undefined;
		id?: undefined;
		data?: undefined;
		message?: undefined;
		code?: undefined;
	},
	unknown
> = schema.define((input) => {
	const data = object(input, ['type', 'value', 'id', 'data', 'message', 'code', 'reason']);
	switch (data.type) {
		case 'success':
			object(data, ['type', 'value']);
			return { type: 'success' as const, value: ValueSchema.parse(data.value) };
		case 'failure':
			object(data, ['type', 'id', 'data', 'message']);
			return {
				type: 'failure' as const,
				id: text(data.id),
				data: snapshot(data.data, 'failure data'),
				message: text(data.message, 0, 2048),
			};
		case 'fault':
			object(data, ['type', 'code', 'message']);
			return { type: 'fault' as const, code: text(data.code), message: text(data.message, 0, 2048) };
		case 'cancelled':
			object(data, ['type', 'reason']);
			return { type: 'cancelled' as const, reason: text(data.reason, 0, 2048) };
		default:
			schema.reject('Unknown workflow outcome.');
	}
});
/** Saved result or failure. A finalizer receives this intended exit before it becomes terminal. */
export type OutcomeType = schema.Output<typeof OutcomeSchema>;
/** Input for the exit-recording activity. The intended result stays fixed while that activity runs. */
export const FinalizationSchema: schema.Reader<{
	run: {
		id: string;
		scope: string;
		definition: {
			kind: 'activity' | 'workflow';
			id: string;
			version: string;
		};
		input: unknown;
	};
	exit: OutcomeType;
}, unknown> = schema.define((input) => {
	const data = object(input, ['run', 'exit']);
	const run = object(data.run, ['id', 'scope', 'definition', 'input']);
	if (!Object.hasOwn(run, 'input')) schema.reject('Finalizer run input is required.');
	return {
		run: {
			id: uuid(run.id),
			scope: text(run.scope),
			definition: IdentitySchema.parse(run.definition),
			input: run.input,
		},
		exit: OutcomeSchema.parse(data.exit),
	};
});
/** Persisted run phases; blocked work retains its obligations and can be repaired. */
export const StateSchema: schema.Reader<
	'failed' | 'ready' | 'advancing' | 'waiting' | 'settling' | 'blocked' | 'completed' | 'cancelled' | 'continued',
	unknown
> = schema.define((input) =>
	choice(input, [
		'ready',
		'advancing',
		'waiting',
		'settling',
		'blocked',
		'completed',
		'failed',
		'cancelled',
		'continued',
	])
);

/** Persisted admission control. Pausing does not revoke permission held by an already claimed attempt. */
export const ControlSchema: schema.Reader<{
	paused: boolean;
	revision: number;
}, unknown> = schema.define((input) => {
	const data = object(input, ['paused', 'revision']);
	if (typeof data.paused !== 'boolean') schema.reject('paused must be a boolean.');
	return { paused: data.paused, revision: integer(data.revision, 0) };
});
/** Admission state and its optimistic revision, separate from attempt recovery epochs. */
export type ControlType = schema.Output<typeof ControlSchema>;
/** An authorized operator supplies attribution and the control revision they inspected. */
export const ControlOptionsSchema: schema.Reader<{
	actor: string;
	reason: string;
	revision: number;
}, unknown> = schema
	.define((input) => {
		const data = object(input, ['actor', 'reason', 'revision']);
		const actor = text(data.actor, 1, 256), reason = text(data.reason, 1, 2048);
		if (!actor.trim() || !reason.trim()) schema.reject('Operator actor and reason cannot be blank.');
		return { actor, reason, revision: integer(data.revision, 0) };
	});
/** Audit attribution and compare-and-set revision. Applications own operator authorization. */
export type ControlOptionsType = schema.Output<typeof ControlOptionsSchema>;

/** Latest accepted effect for one activity job and effect ID. Old attempts cannot replace it. */
export interface ProgressType {
	/** Owning run, which may be a child when child progress is requested. */
	readonly run?: ReferenceType;
	/** Stable instruction path of the job inside its owning run. */
	readonly operation?: string;
	/** Plain report value. The effect envelope remains available for existing consumers. */
	readonly progress?: unknown;
	/** Saved activity job ID, stable when another attempt takes over. */
	readonly job: string;
	/** One-based attempt that published this report. */
	readonly attempt: number;
	/** Storage revision token used to distinguish updates to the same report. */
	readonly revision: string;
	/** Accepted effect envelope, including the effect ID and occurrence key. */
	readonly effect: EffectEncoded;
}

/** Saved status of one accepted run. Closing the observer does not change this state. */
export interface SnapshotType {
	/** Address of this saved run and its exact definition version. */
	readonly ref: ReferenceType;
	/** Decoded result added by the client after successful completion. */
	readonly value?: unknown;
	/** Latest effect reports, bounded to one per job and effect ID. */
	readonly progress?: readonly ProgressType[];
	/** More than 1000 reports matched. Query a child run to inspect a smaller subtree. */
	readonly progressTruncated?: boolean;
	/** Current state. Settling still needs its finalizer; blocked needs inspection before it can continue. */
	readonly state: schema.Output<typeof StateSchema>;
	/** Recovery revision. Manual repair increases it while preserving job IDs and external request keys. */
	readonly epoch: number;
	/** Durable admission control, when supplied by the store. Running work can still finish while paused. */
	readonly control?: ControlType;
	/** Next physical segment of a bounded continuation chain. A continued segment has no business result. */
	readonly continuedTo?: ReferenceType;
	/** Intended result or failure, kept unchanged while its finalizer runs or waits for repair. */
	readonly exit?: OutcomeType;
	/** Machine-readable reason automatic progress stopped. Raw database diagnostics are not included. */
	readonly reason?: string;
}
/** Validate the transport view without choosing an HTTP framework or schema vendor. */
export const SnapshotSchema: schema.Reader<SnapshotType, unknown> = schema.define((input): SnapshotType => {
	const data = object(input, [
		'ref',
		'state',
		'epoch',
		'control',
		'continuedTo',
		'exit',
		'reason',
		'progress',
		'progressTruncated',
		'value',
	]);
	if (data.progressTruncated !== undefined && typeof data.progressTruncated !== 'boolean') {
		schema.reject('progressTruncated must be a boolean.');
	}
	const reports = data.progress === undefined ? undefined : list(data.progress, (input): ProgressType => {
		const report = object(input, ['job', 'attempt', 'revision', 'effect', 'run', 'operation', 'progress']);
		const effect = object(report.effect, ['id', 'key', 'value']);
		return {
			job: uuid(report.job),
			attempt: integer(report.attempt, 1),
			revision: text(report.revision),
			effect: { id: text(effect.id), key: text(effect.key), value: effect.value },
			...(report.run === undefined ? {} : { run: ReferenceSchema.parse(report.run) }),
			...(report.operation === undefined ? {} : { operation: text(report.operation) }),
			...(report.progress === undefined ? {} : { progress: report.progress }),
		};
	}, 1000);
	return {
		ref: ReferenceSchema.parse(data.ref),
		state: StateSchema.parse(data.state),
		epoch: integer(data.epoch, 1),
		...(data.control === undefined ? {} : { control: ControlSchema.parse(data.control) }),
		...(data.continuedTo === undefined ? {} : { continuedTo: ReferenceSchema.parse(data.continuedTo) }),
		...(data.exit === undefined ? {} : { exit: OutcomeSchema.parse(data.exit) }),
		...(data.value === undefined ? {} : { value: data.value }),
		...(data.reason === undefined ? {} : { reason: text(data.reason) }),
		...(reports === undefined ? {} : { progress: reports }),
		...(data.progressTruncated === undefined ? {} : { progressTruncated: data.progressTruncated }),
	};
});
/** Stable runtime rejection, suitable for operator tooling without parsing diagnostic text. */
export class ExecutionError extends Error {
	/** Code that identifies a conflict, invalid attempt permission, capacity limit, or lifetime error. */
	readonly code: string;
	/** Create a durable runtime error without exposing raw database diagnostics. */
	constructor(code: string, message = code) {
		super(message);
		this.name = 'ExecutionError';
		this.code = code;
	}
}
const encoder = new TextEncoder();

/** Canonical value fingerprint version 1. Existing durable value rules supply sorted keys and safe snapshots. */
export async function fingerprint(input: unknown): Promise<string> {
	const bytes = encoder.encode(JSON.stringify(value(input, 'execution identity')));
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	return `1:${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
/** Encode and bound durable values before allocating database work. */
export function encode(input: unknown, maximum: number): schema.Output<typeof ValueSchema> {
	const encoded = value(input, 'execution value');
	if (encoder.encode(JSON.stringify(encoded)).byteLength > maximum) throw new ExecutionError('payload_limit');
	// value() builds the two allowed envelopes around a durable snapshot.
	// Untrusted envelopes still go through ValueSchema when restored.
	return encoded;
}
/** Restore a validated stored value. */
export function decode(input: schema.Output<typeof ValueSchema>): unknown {
	ValueSchema.parse(input);
	return restore(input);
}
/** Snapshot a validated policy so caller mutation cannot change accepted behavior. */
export function policy(input: PolicyType): PolicyType {
	return PolicySchema.parse(snapshot(input, 'policy'));
}
export { address, identity, IdentitySchema, type IdentityType } from './identity.ts';
export { attempt, type AttemptType, PolicySchema, type PolicyType } from './policies.ts';
export {
	type ActivationType,
	type AdmissionType,
	type Claim,
	ContinuationSchema,
	type ContinuationType,
	type ExecutionStore,
	type HostType,
	type IntentType,
	type InvocationType,
	type JobType,
	type LocalActivity,
	type SavedStep,
} from './persistence.ts';
