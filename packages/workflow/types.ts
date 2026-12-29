/** Public types of the workflow package. The groups live in `types/`: definitions, commands, instructions, history and dispatch. This module adds the engine, executor and scheduler types and re-exports the rest. @module */
import type { HostType, SelectionType } from './placement.ts';
import type { Context as BaseContext, Snapshot as ContextSnapshot } from '@okikio/context';
import type { EffectEmitter } from '@okikio/capability/effect';
import type { RequirementScopeOptions } from '@okikio/capability/requirement';
import {
	type ActivityReference,
	type EngineAffinityType,
	type EngineReference,
	type WorkflowContext,
	type WorkflowDefinition,
} from './types/definition.ts';
import { type WorkflowCompletionAny } from './types/commands.ts';
import {
	type WorkflowCommandHandler,
	type WorkflowImplementation,
	type WorkflowInstruction,
} from './types/instructions.ts';
import { type History } from './types/history.ts';
import {
	type ActivityDispatch,
	type ActivityOriginType,
	type ComputeType,
	type EngineCapacityType,
} from './types/dispatch.ts';
export type {
	ActivityAddOptions,
	ActivityClaimOptions,
	ActivityClaimType,
	ActivityDispatch,
	ActivityDispatchStatsType,
	ActivityItemReference,
	ActivityJobResultType,
	ActivityJobType,
	ActivityOriginType,
	ActivityRetryOptions,
	ComputeType,
	EngineCapacityType,
	ExecutorActivityType,
	ExecutorJoinOptions,
	ExecutorLeaseType,
	MemoryDispatchOptions,
} from './types/dispatch.ts';
export type {
	History,
	HistoryCompletionType,
	HistoryEntryType,
	HistoryFailureOccurrenceType,
	HistoryFailureType,
	HistoryInput,
	HistoryOptions,
	HistorySnapshotType,
	HistoryValueType,
	MemoryHistory,
} from './types/history.ts';
export type {
	WorkflowCommandHandler,
	WorkflowControlInstruction,
	WorkflowImplementation,
	WorkflowInstruction,
	WorkflowInstructionDescription,
	WorkflowInstructionIdentity,
	WorkflowMapEntry,
	WorkflowMapInstruction,
	WorkflowMapOptions,
	WorkflowOperation,
	WorkflowOperationFailure,
	WorkflowOperationFailures,
	WorkflowOperations,
	WorkflowOperationValue,
	WorkflowOperationValues,
	WorkflowParallelInstruction,
	WorkflowProgram,
	WorkflowRaceInstruction,
	WorkflowRaceOptions,
	WorkflowRaceResult,
	WorkflowRetryInstruction,
	WorkflowRetryOptions,
	WorkflowSettledValues,
} from './types/instructions.ts';
export type {
	ActivityCommand,
	ActivityCommandOptions,
	ChildOptions,
	ChildWorkflowCommand,
	DurationWaitType,
	EventResult,
	EventWaitType,
	LocalStep,
	StepCommand,
	UntilWaitType,
	WorkflowCancelled,
	WorkflowCommand,
	WorkflowCommandBase,
	WorkflowCommandOptions,
	WorkflowCompletion,
	WorkflowCompletionAny,
	WorkflowContinueCommand,
	WorkflowControlBase,
	WorkflowDeferCommand,
	WorkflowEffectCommand,
	WorkflowEventCommand,
	WorkflowFailure,
	WorkflowFault,
	WorkflowInstructionBase,
	WorkflowParallelOptions,
	WorkflowSignal,
	WorkflowSleepCommand,
	WorkflowSuccess,
	WorkflowTimerCommand,
	WorkflowWaitCommand,
} from './types/commands.ts';
export type {
	ActivityReference,
	EngineAffinityType,
	EngineChoiceModeType,
	EngineChoiceReference,
	EnginePlacementReference,
	EnginePlacementType,
	EngineReference,
	WorkflowAnnotations,
	WorkflowCatalog,
	WorkflowContext,
	WorkflowContextOptions,
	WorkflowDefinition,
	WorkflowDocument,
	WorkflowDurableValue,
	WorkflowFailures,
	WorkflowInput,
	WorkflowOptions,
	WorkflowReference,
	WorkflowResult,
	WorkflowSchema,
	WorkflowSelection,
} from './types/definition.ts';

/** Serializable identity and input for one fenced activity attempt. */
export interface ActivityAttemptType {
	/** Saved placement reaches the provider unchanged; host selection is resolved only inside that provider. */
	readonly location?: SelectionType;
	/** Actual native host selected by the provider, available to the receiving activity. */
	readonly physicalHost?: HostType;
	/** Stable logical job ID shared by every attempt of the same activity request. */
	readonly jobId: string;
	/** One-based Scheduler attempt number for this logical activity job. */
	readonly attempt: number;
	/** Exact queue claim ID that fences all mutations from this attempt. */
	readonly claimId: string;
	/** Stable activity definition ID resolved by the receiving provider. */
	readonly activityId: string;
	/** Activity contract version required by the selected provider. */
	readonly activityVersion: string;
	/** Engine definition ID selected before this attempt was dispatched. */
	readonly engineId: string;
	/** Exact live registration ID whose capacity owns this attempt. */
	readonly registrationId: string;
	/** Provider host ID paired with `generation` for stale-result fencing. */
	readonly hostId: string;
	/** Host generation used to fence results from a replaced live host. */
	readonly generation: number;
	/** Durable workflow instruction identity that admitted this logical job. */
	readonly origin: ActivityOriginType;
	/** Serializable execution-context snapshot restored by the receiving host. */
	readonly context: ContextSnapshot;
	/** Cloneable schema-safe activity input delivered to the selected provider. */
	readonly input: unknown;
	/** True because the Scheduler applied direct active requirements before placement. */
	readonly admitted: true;
}

/** Terminal or retryable result reported by an activity engine provider. */
export type ActivityAttemptResultType =
	| Readonly<{ readonly type: 'success'; readonly value: unknown }>
	| Readonly<{ readonly type: 'failure'; readonly failure: unknown }>
	| Readonly<{ readonly type: 'fault'; readonly fault: unknown }>
	| Readonly<{ readonly type: 'cancelled'; readonly reason: unknown }>
	| Readonly<{ readonly type: 'lost'; readonly reason: unknown; readonly code?: 'busy' | 'lost' }>;

/** Host controls available while one provider owns a fenced attempt. */
export interface ActivityAttemptControl {
	/** Renew the authoritative queue claim after provider liveness evidence. */
	heartbeat(value?: unknown): Promise<void>;
	/** Attempt-owned services; providers must not replace these with unrelated global owners. */
	readonly effect?: import('@okikio/capability/effect').EffectEmitter;
	/** The permission of this activity attempt control. */
	readonly permission?: import('@okikio/authz/permission').PermissionChecker;
}

/** Live execution target registered with one Scheduler. */
export interface EngineProvider {
	/** Exact activity definitions this provider can run. */
	readonly activities: readonly ActivityReference[];
	/** Fulfill one fenced attempt without creating another logical retry. Honor location.host exactly or return lost; providers without physical selection must never ignore it. */
	run(
		ctx: BaseContext,
		attempt: ActivityAttemptType,
		control: ActivityAttemptControl,
	): Promise<ActivityAttemptResultType>;
	/** Best-effort cooperative cancellation for an attempt already dispatched. */
	cancel?(attempt: ActivityAttemptType, reason?: unknown): void | Promise<void>;
}

/** Inputs accepted when registering one live engine provider. */
export interface EngineRegistrationOptions {
	/** Exact engine definition advertised by this live registration. */
	readonly engine: EngineReference;
	/** Live provider that accepts fenced attempts for this registration. */
	readonly provider: EngineProvider;
	/** Stable live-host identity used with generation fencing. */
	readonly hostId: string;
	/** Maximum simultaneous attempts this registration can own. */
	readonly capacity?: number;
	/** Serializable host-affinity facts considered during placement. */
	readonly affinity?: EngineAffinityType;
	/** Optional compute identity; hierarchy-aware hosts can provide `parent`, while flat hosts omit it. */
	readonly compute?: ComputeType;
	/** Provider protocol version recorded for compatibility checks. */
	readonly protocolVersion?: number;
	/** Optional registration lease. Omit for a process-local registration owned by explicit disposal. */
	readonly lease?: Temporal.Duration | Temporal.DurationLike | string;
	/** Transfer provider disposal to the registration when true. */
	readonly disposeProvider?: boolean;
}

/** Live registration handle. Disposal stops new placement and fences late results. */
export interface EngineRegistration extends AsyncDisposable {
	/** Unique registration identity used to fence attempts from other registrations. */
	readonly id: string;
	/** Exact engine definition represented by this registration. */
	readonly engine: EngineReference;
	/** Stable host identity whose reconnects increment generation. */
	readonly hostId: string;
	/** Monotonic host generation used to reject late results after reconnect. */
	readonly generation: number;
	/** Protocol version advertised by the live provider. */
	readonly protocolVersion: number;
	/** Serializable affinity facts used by Scheduler placement. */
	readonly affinity: EngineAffinityType | undefined;
	/** Optional topology-neutral compute identity advertised by this executor. */
	readonly compute: ComputeType | undefined;
	/** Exact activity definitions this provider can execute. */
	readonly activities: readonly ActivityReference[];
	/** Current local admission capacity snapshot. */
	readonly capacity: EngineCapacityType;
	/** Absolute registration lease expiry when the registration is leased. */
	readonly leaseUntil: Temporal.Instant | undefined;
	/** Whether the registration has stopped accepting new placement. */
	readonly draining: boolean;
	/** Extend a leased registration from the Scheduler clock. */
	renew(duration: Temporal.Duration | Temporal.DurationLike | string): Promise<void>;
	/** Change the maximum local attempt capacity advertised for future placement. */
	resize(maximum: number): Promise<void>;
	/** Stop new placement and resolve after active attempts leave the registration. */
	drain(): Promise<void>;
}

/** Options accepted by the standard workflow Scheduler. */
export interface SchedulerOptions {
	/** Borrowed local inbox for event waits. The scheduler never closes it. */
	readonly events?: import('./events.ts').EventInbox;
	/** Optional Scheduler identity used to namespace process-local coordination and diagnostics. */
	readonly id?: string;
	/** Clock used for queue claims, registration leases, and retry scheduling. */
	readonly clock?: BaseContext['clock'];
	/** Non-activity command implementation for timers, signals, children, and events. */
	readonly command?: WorkflowCommandHandler;
	/** Instruction history and replay owner. Omit for non-replayed local execution. */
	readonly history?: History;
	/** Dispose an injected history owner when the Scheduler closes. */
	readonly disposeHistory?: boolean;
	/** Host interpreters used for active workflow and activity admission requirements. */
	readonly requirements?: RequirementScopeOptions;
	/** Authoritative owner for workflow-level effect announcements. */
	readonly effect?: EffectEmitter;
	/** Durable dispatch owner shared by workflow schedulers and independent executors. */
	readonly activityDispatch?: ActivityDispatch;
	/** Maximum items for the default process-local activity dispatch. */
	readonly activityCapacity?: number;
	/** Default activity claim duration before a stalled attempt can be retried. */
	readonly claimDuration?: Temporal.Duration | Temporal.DurationLike | string;
	/** Dispose an injected activity dispatch owner when the Scheduler closes. */
	readonly disposeActivityDispatch?: boolean;
}

/** Options accepted by the independently hosted activity executor. */
export interface ExecutorOptions extends EngineRegistrationOptions {
	/** Durable dispatch owner shared with one or more workflow schedulers. */
	readonly dispatch: ActivityDispatch;
	/** Parent host lifetime. Omit to create an independently owned root lifetime. */
	readonly ctx?: BaseContext;
	/** Attempt claim duration renewed by activity heartbeats. */
	readonly claimDuration?: Temporal.Duration | Temporal.DurationLike | string;
}

/** Workflow interpreter and activity-placement authority. */
export interface Scheduler extends AsyncDisposable {
	/** Advance one deterministic workflow instruction through the Scheduler authority. */
	schedule(ctx: WorkflowContext, instruction: WorkflowInstruction, path: string): Promise<WorkflowCompletionAny>;
	/** Register one live execution provider for an exact engine definition. */
	register(options: EngineRegistrationOptions): Promise<EngineRegistration>;
	/** Stop new scheduling and release Scheduler-owned state. */
	close(reason?: unknown): Promise<void>;
}

/** Inputs accepted while executing one workflow implementation. */
export interface WorkflowRunOptions<Workflow extends WorkflowDefinition> {
	/** Borrowed parent execution context for this workflow run. */
	readonly ctx: WorkflowContext<Workflow>;
	/** Exact deterministic workflow implementation to replay and advance. */
	readonly implementation: WorkflowImplementation<Workflow>;
	/** Scheduler authority used for every yielded instruction. */
	readonly scheduler: Scheduler;
}
export type { SelectionType } from './placement.ts';
export type { EffectDefinition } from '@okikio/capability/effect/types';
export type { Codec } from '@okikio/schema/codec/types';
export type { Input } from '@okikio/schema/types';
export type { Output } from '@okikio/schema/types';
export type { DefinitionInput } from '@okikio/collection/catalog/types';
export type { ContractOutput } from '@okikio/schema/codec/types';
export type { Contract } from '@okikio/schema/codec/types';
export type { CatalogEntryIdentity } from '@okikio/collection/catalog/types';
export type { Definition } from '@okikio/result/failure/types';
export type { RequirementDefinition } from '@okikio/capability/requirement/types';
export type { ResiliencePolicy } from '@okikio/capability/resilience/types';
export type { EffectDefinitions } from '@okikio/capability/effect/types';
export type { RequirementInput } from '@okikio/capability/requirement/types';
export type { DefinitionEntry } from '@okikio/collection/catalog/types';
export type { Occurrences } from '@okikio/result/failure/types';
export type { Context } from '@okikio/context/types';
export type { Result } from '@okikio/result';
export type { Snapshot } from '@okikio/context/types';
export type { BoundaryType } from './placement.ts';
export type { HostType } from './placement.ts';
export type { EffectEmitter } from '@okikio/capability/effect/types';
export type { PermissionChecker } from '@okikio/authz/permission/types';
export type { RequirementScopeOptions } from '@okikio/capability/requirement/types';
export type { Catalog } from '@okikio/collection/catalog/types';
export type { CatalogSelection } from '@okikio/collection/catalog/types';
export type { RequirementDocument } from '@okikio/capability/requirement/types';
export type { Instrument } from '@okikio/telemetry/instrument';
export type { ResourceCollection } from '@okikio/capability/resource/types';
export type { Reader } from '@okikio/schema';
export type { ContractInput } from '@okikio/schema/codec/types';
export type { EffectEncoded } from '@okikio/capability/effect/types';
export type { TraceType } from '@okikio/telemetry/instrument';
export type { ResourceDefinition } from '@okikio/capability/resource/types';
export type { Clock } from '@okikio/context/types';
export type { EffectValueInput } from '@okikio/capability/effect/types';
export type { EffectSchema } from '@okikio/capability/effect/types';
export type { EffectOccurrence } from '@okikio/capability/effect/types';
export type { DecodeInput } from '@okikio/schema/codec/types';
export type { Decoded } from '@okikio/schema/codec/types';
export type { CatalogBrand } from '@okikio/collection/catalog/types';
export type { CatalogSelectionBrand } from '@okikio/collection/catalog/types';
export type { CatalogLike } from '@okikio/collection/catalog/types';
export type { TimeoutPolicy } from '@okikio/capability/resilience/types';
export type { IdempotencyPolicy } from '@okikio/capability/resilience/types';
export type { RetryPolicy } from '@okikio/capability/resilience/types';
export type { CircuitBreakerPolicy } from '@okikio/capability/resilience/types';
export type { BulkheadPolicy } from '@okikio/capability/resilience/types';
export type { RateLimitPolicy } from '@okikio/capability/resilience/types';
export type { BodyLimitPolicy } from '@okikio/capability/resilience/types';
export type { Occurrence } from '@okikio/result/failure/types';
export type { Success } from '@okikio/result';
export type { Failure } from '@okikio/result';
export type { PermissionRequest } from '@okikio/authz/permission/types';
export type { PermissionDecision } from '@okikio/authz/permission/types';
export type { RequirementInterpreter } from '@okikio/capability/requirement/types';
export type { UnknownRequirementPolicyType } from '@okikio/capability/requirement/types';
export type { Attributes } from '@okikio/telemetry/instrument';
export type { Observation } from '@okikio/telemetry/instrument';
export type { ResourceDependencies } from '@okikio/capability/resource/types';
export type { EnvironmentRequirement } from '@okikio/env/types';
export type { ValuedCatalogEntry } from '@okikio/collection/catalog/types';
export type { ResourceHealth } from '@okikio/capability/resource/types';
export type { ResourceDocumentation } from '@okikio/capability/resource/types';
export type { ResourceValue } from '@okikio/capability/resource/types';
export type { ValidationOptionsType } from '@okikio/schema';
export type { Value } from '@okikio/telemetry/types';
export type { CatalogEntryValue } from '@okikio/collection/catalog/types';
export type { EffectValue } from '@okikio/capability/effect/types';
export type { Data } from '@okikio/result/failure/types';
export type { PermissionDefinition } from '@okikio/authz/permission/types';
export type { PermissionTarget } from '@okikio/authz/permission/types';
export type { Decision } from '@okikio/authz/permission/types';
export type { EnvironmentFields } from '@okikio/env/types';
export type { EnvironmentDefinition } from '@okikio/env/types';
export type { EnvironmentRequirementField } from '@okikio/env/types';
export type { PermissionSchema } from '@okikio/authz/permission/types';
export type { EnvironmentField } from '@okikio/env/types';
export type { EnvironmentSourceInput } from '@okikio/env/types';
export type { InferEnvironmentFields } from '@okikio/env/types';
export type { EnvironmentParseResult } from '@okikio/env/types';
export type { EnvironmentFieldKind } from '@okikio/env/types';
export type { EnvironmentFieldMetadata } from '@okikio/env/types';
export type { InferEnvironmentField } from '@okikio/env/types';
export type { EnvironmentSource } from '@okikio/env/types';
export type { EnvironmentRecord } from '@okikio/env/types';
export type { EnvironmentIssue } from '@okikio/env/types';
export type { SelectionSchema } from './placement.ts';
export type { IdentitySchema } from './execution.ts';
export type { OutcomeSchema } from './execution.ts';
export type { attempt } from './execution.ts';
export type { StateSchema } from './execution.ts';
export type { ValueSchema } from './execution.ts';
export type { TriggerSchema } from './trigger.ts';
export type { HostSchema } from './placement.ts';
export type { TraceSchema } from '@okikio/telemetry/types';
export type { resourceDependenciesType } from '@okikio/capability/resource/types';
export type { resourceEnvironmentType } from '@okikio/capability/resource/types';
export type { catalogEntryValue } from '@okikio/collection/catalog/types';
export type { catalogBrand } from '@okikio/collection/catalog/types';
export type { catalogSelectionBrand } from '@okikio/collection/catalog/types';
export type { ObjectReader } from '@okikio/schema/types';
export type { JsonReader } from '@okikio/schema';
export type { Shape } from '@okikio/schema/types';
export type { UnknownKeys } from '@okikio/schema/types';
export type { ObjectOutput } from '@okikio/schema/types';
export type { UnknownOutput } from '@okikio/schema/types';
export type { UnknownInput } from '@okikio/schema/types';
export type { ObjectInput } from '@okikio/schema/types';
export type { objectShape } from '@okikio/schema/types';
export type { objectPolicy } from '@okikio/schema/types';
export type { OptionalInputKeys, OptionalOutputKeys } from '@okikio/schema/types';
