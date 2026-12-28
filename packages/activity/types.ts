import type { HostType, SelectionType } from '@okikio/workflow/types';
import type { ExecutionContext } from '@okikio/capability/execution';
import type { Contract, ContractOutput } from '@okikio/schema/codec';
import type { DefinitionEntry } from '@okikio/collection/catalog';

import type { Catalog, CatalogSelection, DefinitionInput as CatalogDefinitionInput } from '@okikio/collection/catalog';
import type { Context as BaseContext } from '@okikio/context';
import type { EffectDefinitions, EffectEmitter } from '@okikio/capability/effect';
import type { Definition as FailureDefinition, Occurrences as FailureOccurrences } from '@okikio/result/failure';
import type { PermissionChecker, PermissionRuntime } from '@okikio/authz/permission';
import type { ResourceCollection, ResourceDefinition } from '@okikio/capability/resource';
import type {
	RequirementDefinition,
	RequirementDocument,
	RequirementInput,
	RequirementRuntime,
} from '@okikio/capability/requirement';
import type { ResilienceInput, ResiliencePolicy } from '@okikio/capability/resilience';
import type { Result as ExplicitResult } from '@okikio/result';
import type {
	ActivityCommandOptions,
	ActivityReference,
	Claim,
	InvocationType,
	WorkflowOperation,
} from '@okikio/workflow';
import type {
	EngineDefinition,
	EnginePlacementDocumentType,
	EnginePlacementInputType,
	EnginePlacementType,
} from './engine.ts';

/** Standard Schema contract accepted by activity inputs and results. */
export type ActivitySchema<Input = unknown, Output = Input> = Contract<Input, Output>;

/** Options accepted by `activities.define()`. */
export interface ActivityOptions {
	/** Stable external-work identity used by workflow instructions, providers, and documentation. */
	readonly id: string;
	/** Contract version used to distinguish incompatible activity shapes. */
	readonly version: string;
	/** Human-readable activity purpose used by documentation and diagnostics. */
	readonly description?: string;
	/** Schema that validates activity input before execution. */
	readonly input: ActivitySchema;
	/** Schema that validates successful activity output. */
	readonly result: ActivitySchema;
	/** Expected failure definitions or data declared by this activity. */
	readonly failures?: CatalogDefinitionInput<FailureDefinition>;
	/** One-way consequences this activity can announce. */
	readonly effects?: EffectDefinitions;
	/** Ordered execution targets. Defaults to engine.local; selecting a remote target remains explicit. */
	readonly placement?: EnginePlacementInputType;
	/** Resource definitions or collection available to this activity. */
	readonly resources?: CatalogDefinitionInput<ResourceDefinition>;
	/** Requirements owned directly by this activity. Resource requirements stay on their resources. */
	readonly requirements?: RequirementInput;
	/** Static resilience policies applied at the activity lifecycle. */
	readonly resilience?: ResilienceInput;
}

/** Immutable external-work contract. */
export interface ActivityDefinition<Authoring extends ActivityOptions = ActivityOptions> extends ActivityReference {
	/** Stable discriminant for this activity value. */
	readonly kind: 'activity';
	/** Contract version used to distinguish incompatible activity shapes. */
	readonly version: Authoring['version'];
	/** Exact authored identity retained for typed catalogs and invocation. */
	readonly id: Authoring['id'];
	/** Human-readable activity purpose used by documentation and diagnostics. */
	readonly description?: string;
	/** Standard Schema contract that validates activity input before an attempt starts. */
	readonly input: Authoring['input'];
	/** Standard Schema contract that validates successful activity output before completion. */
	readonly result: Authoring['result'];
	/** Expected failure definitions or data declared by this activity. */
	readonly failures: readonly DefinitionEntry<Authoring['failures']>[];
	/** Declared effect definitions or scoped effect state associated with this activity. */
	readonly effects: readonly DefinitionEntry<Authoring['effects']>[];
	/** Ordered engine placement declaration used before attempt dispatch. */
	readonly placement: EnginePlacementType;
	/** Resource definitions or collection available to this activity. */
	readonly resources: readonly DefinitionEntry<Authoring['resources']>[];
	/** Direct requirements only. Use inspection utilities for reachable requirements. */
	readonly requirements: readonly RequirementDefinition[];
	/** Static resilience policies applied at the activity lifecycle. */
	readonly resilience: readonly ResiliencePolicy[];
}

/** Input value inferred from an activity definition. */
export type ActivityInput<Activity extends ActivityDefinition> = ContractOutput<Activity['input']>;

/** Result value inferred from an activity definition. */
export type ActivityResult<Activity extends ActivityDefinition> = ContractOutput<Activity['result']>;

/** Resource union declared by an activity. */
export type ActivityResources<Activity extends ActivityDefinition> = Activity['resources'][number];

/** Declared failure occurrence union inferred from an activity. */
export type ActivityFailures<Activity extends ActivityDefinition> = FailureOccurrences<Activity['failures'][number]>;

/** One concrete local activity-attempt context. */
export interface ActivityContext<Activity extends ActivityDefinition = ActivityDefinition>
	extends ExecutionContext<ActivityResources<Activity>> {
	/** Permission state for dynamic checks declared by this activity attempt. */
	readonly permissions: PermissionRuntime;
	/** Exact activity definition whose implementation is running. */
	readonly activity: Activity;
	/** Engine definition selected by the Scheduler for this attempt. */
	readonly engine: EngineDefinition;
	/** Stable logical activity-job identity shared by every retry attempt. */
	readonly jobId: string;
	/** Actual pooled host for this attempt. Save it with the exact executor to route later work to the same native resource owner. */
	readonly physicalHost?: HostType;
	/** One-based attempt number assigned by the Scheduler. */
	readonly attempt: number;
	/** Schema-validated activity input. */
	readonly input: ActivityInput<Activity>;
	/** Temporary permission to finish a saved job attempt. Utils supplies it; local calls have no claim. */
	readonly claim: Claim | undefined;
	/** Report attempt liveness or provider-specific progress to the owning Scheduler. */
	heartbeat(value?: unknown): Promise<void>;
}

/** Concrete behavior bound to one exact activity definition. Placement remains host-owned. */
export interface ActivityImplementation<Activity extends ActivityDefinition = ActivityDefinition> {
	/** Exact definition this behavior implements. */
	readonly definition: Activity;
	/** Perform one activity attempt with validated input and scoped resources. */
	run(ctx: ActivityContext<Activity>): ActivityResult<Activity> | Promise<ActivityResult<Activity>>;
	/** Invoke through the standard activity lifecycle from a durable local host. */
	invoke(options: InvocationType): Promise<ActivityResult<Activity>>;
}

/** Options accepted by `activities.implement()`. */
export interface ActivityImplementationOptions<Activity extends ActivityDefinition> {
	/** Concrete activity behavior bound to the exact definition. */
	run: ActivityImplementation<Activity>['run'];
}

/** Options stored in one serializable workflow activity request. */
export interface ActivityRequestOptions extends ActivityCommandOptions {}

/** Inputs accepted by direct `activities.run()`. */
export interface ActivityRunOptions<Activity extends ActivityDefinition> {
	/** Passed by a durable host. Direct local execution cannot satisfy physical pool placement. */
	readonly location?: SelectionType;
	/** Exact local implementation to invoke. */
	readonly implementation: ActivityImplementation<Activity>;
	/** Engine identity recorded in the local attempt context. */
	readonly engine: EngineDefinition;
	/** Untrusted input validated against the activity definition before work starts. */
	readonly input: unknown;
	/** Borrowed parent context that owns cancellation and timing above this attempt. */
	readonly ctx: BaseContext;
	/** Borrowed resource collection used for declared lazy resource acquisition. */
	readonly resources: ResourceCollection;
	/** Stable logical job identity supplied by the caller or Scheduler. */
	readonly jobId: string;
	/** Actual pooled host for this attempt. Save it with the exact executor to route later work to the same native resource owner. */
	readonly physicalHost?: HostType;
	/** Current one-based attempt number. */
	readonly attempt: number;
	/** Temporary permission supplied by the saved-job worker. A local caller cannot create valid permission. */
	readonly claim?: Claim;
	/** Optional policy evaluator used by dynamic permission checks. */
	readonly permission?: PermissionChecker;
	/** Optional authoritative owner for declared effect announcements. */
	readonly effect?: EffectEmitter;
	/** Additional requirement-family interpreters available to this direct host. */
	readonly requirements?: RequirementRuntime;
	/** Skip direct admission requirements when the owning Scheduler already applied them before placement. */
	readonly admitted?: boolean;
	/** Optional liveness callback owned by the activity-attempt authority. */
	readonly heartbeat?: (value?: unknown) => void | Promise<void>;
	/** Optional cooperative pause gate supplied by the owning Task or remote host. */
	readonly checkpoint?: () => Promise<void>;
}

/** Options for one checked local call, without a saved job or retry policy. */
export interface ActivityCallOptions {
	/** Borrow cancellation from this caller. The call never closes the supplied context. */
	readonly ctx?: BaseContext;
	/** Exact current-host engine identity. Defaults to engine.local; no remote engine is selected for you. */
	readonly engine?: EngineDefinition;
	/**
	 * Supply bindings to open resources for this call, or borrow an existing collection
	 * to reuse resources across calls. Omit this when the activity needs no resources.
	 * Bindings receive no native host facilities; use resource.open() for custom host construction.
	 */
	readonly resources?:
		| ResourceCollection
		| import('@okikio/capability/resource').ResourceImplementationAny
		| readonly import('@okikio/capability/resource').ResourceImplementationAny[]
		| import('@okikio/capability/resource').ResourceImplementationSet;
	/** Authoritative evaluator for declared permission checks. Omission grants no permissions. */
	readonly permission?: PermissionChecker;
	/** Owner of declared effects; omission does not invent an effect recipient. */
	readonly effect?: EffectEmitter;
	/** Explicit interpreters for requirement families. Unknown requirements still reject. */
	readonly requirements?: RequirementRuntime;
}

/** Named activity catalog. */
export type ActivityCatalog<Entries extends Readonly<Record<PropertyKey, ActivityDefinition>>> = Catalog<
	Entries[keyof Entries],
	Entries
>;

/** Key-preserving activity catalog selection. */
export type ActivitySelection<
	Entry extends ActivityDefinition,
	Entries extends Readonly<Record<PropertyKey, Entry>>,
> = CatalogSelection<Entry, Entries>;

/** JSON-safe activity documentation. */
export interface ActivityDocument {
	/** Stable external-work identity used by workflow instructions, providers, and documentation. */
	readonly id: string;
	/** Contract version used to distinguish incompatible activity shapes. */
	readonly version: string;
	/** Human-readable activity purpose used by documentation and diagnostics. */
	readonly description?: string;
	/** Standard Schema vendor reported by the input contract for documentation. */
	readonly inputVendor: string;
	/** Standard Schema vendor reported by the result contract for documentation. */
	readonly resultVendor: string;
	/** Expected failure definitions or data declared by this activity. */
	readonly failures: readonly string[];
	/** Effect definitions that code in this activity may announce. */
	readonly effects: readonly string[];
	/** Ordered JSON-safe engine placement documentation. */
	readonly placement: readonly EnginePlacementDocumentType[];
	/** Resource definitions or collection available to this activity. */
	readonly resources: readonly string[];
	/** Requirements owned directly by this activity; reachable dependency requirements remain separate. */
	readonly requirements: readonly RequirementDocument[];
	/** Static resilience policies applied at the activity lifecycle. */
	readonly resilience: readonly string[];
}

/** Explicit result returned by `activities.try()`. */
export type ActivityTryResult<Activity extends ActivityDefinition> = ExplicitResult<
	ActivityResult<Activity>,
	ActivityFailures<Activity>
>;

/** Yieldable workflow request for one activity. */
export type ActivityOperation<Activity extends ActivityDefinition> = WorkflowOperation<
	ActivityResult<Activity>,
	ActivityFailures<Activity>
>;
export type { DefinitionInput } from '@okikio/collection/catalog/types';
export type { ContractInput } from '@okikio/schema/codec/types';
export type { WorkflowOperation } from '@okikio/workflow/types';
export type { Contract } from '@okikio/schema/codec/types';
export type { Definition } from '@okikio/result/failure/types';
export type { EffectDefinitions } from '@okikio/capability/effect/types';
export type { ResourceDefinition } from '@okikio/capability/resource/types';
export type { RequirementInput } from '@okikio/capability/requirement/types';
export type { ResilienceInput } from '@okikio/capability/resilience/types';
export type { ActivityReference } from '@okikio/workflow/types';
export type { DefinitionEntry } from '@okikio/collection/catalog/types';
export type { RequirementDefinition } from '@okikio/capability/requirement/types';
export type { ResiliencePolicy } from '@okikio/capability/resilience/types';
export type { ContractOutput } from '@okikio/schema/codec/types';
export type { Occurrences } from '@okikio/result/failure/types';
export type { ExecutionContext } from '@okikio/capability/execution';
export type { PermissionRuntime } from '@okikio/authz/permission/types';
export type { HostSchema, HostType } from '@okikio/workflow/types';
export type { Claim } from '@okikio/workflow';
export type { InvocationType } from '@okikio/workflow';
export type { ActivityCommandOptions } from '@okikio/workflow/types';
export type { SelectionType } from '@okikio/workflow/types';
export type { Context } from '@okikio/context/types';
export type { ResourceCollection } from '@okikio/capability/resource/types';
export type { PermissionChecker } from '@okikio/authz/permission/types';
export type { EffectEmitter } from '@okikio/capability/effect/types';
export type { RequirementRuntime } from '@okikio/capability/requirement/types';
export type { ResourceImplementationAny } from '@okikio/capability/resource/types';
export type { ResourceImplementationSet } from '@okikio/capability/resource/types';
export type { Catalog } from '@okikio/collection/catalog/types';
export type { CatalogSelection } from '@okikio/collection/catalog/types';
export type { RequirementDocument } from '@okikio/capability/requirement/types';
export type { Result } from '@okikio/result';
export type { Occurrence } from '@okikio/result/failure/types';
export type { ComputeType } from '@okikio/workflow/types';
export type { CatalogEntryIdentity } from '@okikio/collection/catalog/types';
export type { EngineProvider } from '@okikio/workflow/types';
export type { StartOptionsType } from '@okikio/worker/process/types';
export type { Adapter } from '@okikio/worker/process/types';
export type { ActivityAttemptType } from '@okikio/workflow/types';
export type { Pool } from '@okikio/pool/types';
export type { Host } from './process.ts';
export type { ProcessServer } from '@okikio/worker/process/channel/types';
export type { WorkerOpenOptions } from '@okikio/worker/thread/types';
export type { RawWorkerScope } from '@okikio/worker/thread/types';
export type { WorkerServer } from '@okikio/worker/thread/types';
export type { ActivityAttemptControl } from '@okikio/workflow/types';
export type { Owned } from '@okikio/context/types';
export type { Process } from '@okikio/worker/process/types';
export type { ProcessChannel } from '@okikio/worker/process/channel/types';
export type { WireResultType } from './transport.ts';
export type { Active } from './process.ts';
export type { CatalogBrand } from '@okikio/collection/catalog/types';
export type { CatalogSelectionBrand } from '@okikio/collection/catalog/types';
export type { CatalogLike } from '@okikio/collection/catalog/types';
export type { Codec } from '@okikio/schema/codec/types';
export type { DecodeInput } from '@okikio/schema/codec/types';
export type { Decoded } from '@okikio/schema/codec/types';
export type { EffectDefinition } from '@okikio/capability/effect/types';
export type { EffectCreateOptions, EffectOccurrence, EffectValueInput } from '@okikio/capability/effect/types';
export type { ResourceDependencies } from '@okikio/capability/resource/types';
export type { EnvironmentRequirement } from '@okikio/env/types';
export type { ValuedCatalogEntry } from '@okikio/collection/catalog/types';
export type { ResourceHealth } from '@okikio/capability/resource/types';
export type { ResourceDocumentation } from '@okikio/capability/resource/types';
export type { ResourceFactoryAny } from '@okikio/capability/resource/types';
export type { ResourceValue } from '@okikio/capability/resource/types';
export type { WorkflowSchema } from '@okikio/workflow/types';
export type { EnginePlacementReference } from '@okikio/workflow/types';
export type { WorkflowCommandOptions } from '@okikio/workflow/types';
export type { EngineAffinityType } from '@okikio/workflow/types';
export type { BoundaryType } from '@okikio/workflow/types';
export type { ActivityOriginType } from '@okikio/workflow/types';
export type { Snapshot } from '@okikio/context/types';
export type { ActivityAttemptResultType } from '@okikio/workflow/types';
export type { TimeoutPolicy } from '@okikio/capability/resilience/types';
export type { IdempotencyPolicy } from '@okikio/capability/resilience/types';
export type { RetryPolicy } from '@okikio/capability/resilience/types';
export type { CircuitBreakerPolicy } from '@okikio/capability/resilience/types';
export type { BulkheadPolicy } from '@okikio/capability/resilience/types';
export type { RateLimitPolicy } from '@okikio/capability/resilience/types';
export type { BodyLimitPolicy } from '@okikio/capability/resilience/types';
export type { Scope } from '@okikio/capability/execution';
export type { Resources } from '@okikio/context/types';
export type { PermissionRequest } from '@okikio/authz/permission/types';
export type { PermissionDecision } from '@okikio/authz/permission/types';
export type { PermissionDefinition } from '@okikio/authz/permission/types';
export type { Output } from '@okikio/schema/types';
export type { Clock } from '@okikio/context/types';
export type { Instrument } from '@okikio/telemetry/instrument';
export type { RequirementInterpreter } from '@okikio/capability/requirement/types';
export type { UnknownRequirementPolicyType } from '@okikio/capability/requirement/types';
export type { Success } from '@okikio/result';
export type { Failure } from '@okikio/result';
export type { Data } from '@okikio/result/failure/types';
export type { OutputModeType } from '@okikio/worker/process/types';
export type { TreeModeType } from '@okikio/worker/process/types';
export type { ShutdownPolicyType } from '@okikio/worker/process/types';
export type { SignalType } from '@okikio/telemetry/events';
export type { SpawnOptionsType } from '@okikio/worker/process/types';
export type { Spawned } from '@okikio/worker/process/types';
export type { PoolEventType } from '@okikio/telemetry/events';
export type { Lease } from '@okikio/pool/types';
export type { Stats } from '@okikio/pool/types';
export type { PayloadBudgetType } from '@okikio/worker/protocol';
export type { WorkerProtocol } from '@okikio/worker/thread/types';
export type { WorkerFactory } from '@okikio/worker/thread/types';
export type { WorkerNoticeSink } from '@okikio/worker/thread/types';
export type { WorkerCallRun } from '@okikio/worker/thread/types';
export type { WorkerTransferable } from '@okikio/worker/thread/types';
export type { WorkerMessageEvent } from '@okikio/worker/thread/types';
export type { WorkerHandle } from '@okikio/worker/thread/types';
export type { CatalogEntryValue } from '@okikio/collection/catalog/types';
export type { ResourceCreateArgumentsAny } from '@okikio/capability/resource/types';
export type { EngineChoiceReference } from '@okikio/workflow/types';
export type { WorkflowAnnotations } from '@okikio/workflow/types';
export type { StdioType } from '@okikio/worker/process/types';
export type { StatusType } from '@okikio/worker/process/types';
export type { ProcessEventType } from '@okikio/telemetry/events';
export type { ProcessExitType } from '@okikio/worker/process/types';
export type { ProcessChannelEventType } from '@okikio/telemetry/events';
export type { ProcessRequestOptions } from '@okikio/worker/process/channel/types';
export type { Encoded } from '@okikio/result/failure/types';
export type { EffectSchema } from '@okikio/capability/effect/types';
export type { EffectValue } from '@okikio/capability/effect/types';
export type { EnvironmentFields } from '@okikio/env/types';
export type { EnvironmentDefinition } from '@okikio/env/types';
export type { EnvironmentRequirementField } from '@okikio/env/types';
export type { EffectContext } from '@okikio/capability/effect/types';
export type { RequirementContext } from '@okikio/capability/requirement/types';
export type { ResourceResolver } from '@okikio/capability/resource/types';
export type { PermissionSchema } from '@okikio/authz/permission/types';
export type { PermissionTarget } from '@okikio/authz/permission/types';
export type { Decision } from '@okikio/authz/permission/types';
export type { Attributes } from '@okikio/telemetry/instrument';
export type { Observation } from '@okikio/telemetry/instrument';
export type { TraceType } from '@okikio/telemetry/instrument';
export type { Protocol } from '@okikio/worker/protocol';
export type { WorkerFactoryOptions } from '@okikio/worker/thread/types';
export type { RawWorker } from '@okikio/worker/thread/types';
export type { WorkerTerminationType } from '@okikio/worker/thread/types';
export type { WorkerEventType } from '@okikio/telemetry/events';
export type { WorkerRequestOptions } from '@okikio/worker/thread/types';
export type { ResourceCreateContext } from '@okikio/capability/resource/types';
export type { EngineChoiceModeType } from '@okikio/workflow/types';
export type { EngineReference } from '@okikio/workflow/types';
export type { EnvironmentField } from '@okikio/env/types';
export type { EnvironmentSourceInput } from '@okikio/env/types';
export type { InferEnvironmentFields } from '@okikio/env/types';
export type { EnvironmentParseResult } from '@okikio/env/types';
export type { EffectRuntime } from '@okikio/capability/effect/types';
export type { Value } from '@okikio/telemetry/types';
export type { Call } from '@okikio/worker/protocol';
export type { CompatibilityType } from '@okikio/worker/protocol';
export type { WorkerErrorEvent } from '@okikio/worker/thread/types';
export type { EnvironmentFieldKind } from '@okikio/env/types';
export type { EnvironmentFieldMetadata } from '@okikio/env/types';
export type { InferEnvironmentField } from '@okikio/env/types';
export type { EnvironmentSource } from '@okikio/env/types';
export type { EnvironmentRecord } from '@okikio/env/types';
export type { EnvironmentIssue } from '@okikio/env/types';
export type { resourceDependenciesType } from '@okikio/capability/resource/types';
export type { resourceEnvironmentType } from '@okikio/capability/resource/types';
export type { SelectionSchema } from '@okikio/workflow/types';
export type { catalogEntryValue } from '@okikio/collection/catalog/types';
export type { catalogBrand } from '@okikio/collection/catalog/types';
export type { catalogSelectionBrand } from '@okikio/collection/catalog/types';
export type { TraceSchema } from '@okikio/telemetry/types';
export type { Reader } from '@okikio/schema';
export type { ValidationOptionsType } from '@okikio/schema';
export type { JsonReader, ObjectReader } from '@okikio/schema';
export type { ObjectInput, ObjectOutput, Shape, UnknownInput, UnknownKeys, UnknownOutput } from '@okikio/schema/types';
export type { Input, OptionalInputKeys, OptionalOutputKeys } from '@okikio/schema/types';
