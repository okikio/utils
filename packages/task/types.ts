import type { ExecutionContext } from '@okikio/capability/execution';
import type { ProgressEffect } from './progress.ts';
import type { EffectDefinition, EffectEmitter, EffectOccurrence } from '@okikio/capability/effect';
import type { Observable } from '@okikio/observables/observable';
import type { Context as BaseContext } from '@okikio/context';
import type { RequirementRuntime } from '@okikio/capability/requirement';
import type { ResourceCollection, ResourceDefinition } from '@okikio/capability/resource';

/** Lifecycle state of one process-local Task. */
export type TaskStatusType = 'running' | 'pausing' | 'paused' | 'cancelling' | 'completed' | 'failed' | 'cancelled';

/** Context supplied to one process-local Task operation. */
export interface TaskContext<Allowed extends ResourceDefinition = never> extends ExecutionContext<Allowed> {}

/** Options accepted by `tasks.start()`. */
export interface TaskOptions<Allowed extends ResourceDefinition = never, Progress extends EffectDefinition = never> {
	/** Optional custom progress effect. The standard ProgressEffect is always recognized. */
	readonly progress?: Progress;
	/** Additional effects this task may emit. */
	readonly effects?: readonly EffectDefinition[];
	/** Borrowed recipient for effects other than progress. */
	readonly emitter?: EffectEmitter;
	/** Subscriber failures are diagnostic and never change done. */
	readonly onError?: (error: unknown) => void;
	/** Optional stable local identity used for correlation inside the parent execution. */
	readonly id?: string;
	/** Borrowed parent execution context. The Task creates its own child cancellation lifetime. */
	readonly ctx?: BaseContext;
	/** Borrowed resource collection. The Task never disposes the collection. */
	readonly resources?: ResourceCollection;
	/** Definitions the Task is allowed to borrow from the collection. */
	readonly allowed?: readonly Allowed[];
	/** Requirement interpreters inherited by resource use inside this Task. */
	readonly requirements?: RequirementRuntime;
}

/** One process-local structured execution lifetime. */
export interface Task<Value, Progress extends EffectDefinition = typeof ProgressEffect> extends AsyncDisposable {
	/** Latest accepted progress occurrence. Its value follows the declared effect schema. */
	readonly progress: EffectOccurrence<Progress> | undefined;
	/** Coalesced progress observations. done still owns completion and cleanup. */
	readonly updates: Observable<EffectOccurrence<Progress>>;
	/** Terminal authority for the operation result. */
	readonly done: Promise<Value>;
	/** Abort signal for the Task-owned local execution lifetime. */
	readonly signal: AbortSignal;
	/** Current synchronous lifecycle snapshot. `done` remains terminal authority. */
	readonly status: TaskStatusType;
	/** Request a cooperative pause and resolve when the Task reaches a checkpoint or becomes terminal. */
	pause(): Promise<void>;
	/** Release the current pause generation. */
	resume(): void;
	/** Cancel active work and resolve after its owned cleanup has stopped. */
	cancel(reason?: unknown): Promise<void>;
}
export type { JsonReader } from '@okikio/schema';
export type { Output } from '@okikio/schema/types';
export type { Input } from '@okikio/schema/types';
export type { EffectDefinition } from '@okikio/capability/effect/types';
export type { Codec } from '@okikio/schema/codec/types';
export type { Reader } from '@okikio/context/state';
export type { Options } from '@okikio/context/state';
export type { Mapped, Projection } from '@okikio/context/state';
export type { ResourceDefinition } from '@okikio/capability/resource/types';
export type { ExecutionContext } from '@okikio/capability/execution';
export type { EffectEmitter } from '@okikio/capability/effect/types';
export type { Context } from '@okikio/context/types';
export type { ResourceCollection } from '@okikio/capability/resource/types';
export type { RequirementRuntime } from '@okikio/capability/requirement/types';
export type { ContractInput, DecodeInput } from '@okikio/schema/codec/types';
export type { EffectCreateOptions, EffectOccurrence, EffectValueInput } from '@okikio/capability/effect/types';
export type { EffectSchema } from '@okikio/capability/effect/types';
export type { CatalogEntryIdentity } from '@okikio/collection/catalog/types';
export type { EffectValue } from '@okikio/capability/effect/types';
export type { Change } from '@okikio/context/state';
export type { SubscribeOptions } from '@okikio/context/state';
export type { Subscription } from '@okikio/context/state';
export type { ResourceDependencies } from '@okikio/capability/resource/types';
export type { EnvironmentRequirement } from '@okikio/env/types';
export type { ValuedCatalogEntry } from '@okikio/collection/catalog/types';
export type { RequirementDefinition } from '@okikio/capability/requirement/types';
export type { DefinitionInput } from '@okikio/collection/catalog/types';
export type { ResourceHealth } from '@okikio/capability/resource/types';
export type { ResourceDocumentation } from '@okikio/capability/resource/types';
export type { ResourceValue } from '@okikio/capability/resource/types';
export type { Scope } from '@okikio/capability/execution';
export type { Resources } from '@okikio/context/types';
export type { Clock } from '@okikio/context/types';
export type { Instrument } from '@okikio/telemetry/instrument';
export type { RequirementInterpreter } from '@okikio/capability/requirement/types';
export type { UnknownRequirementPolicyType } from '@okikio/capability/requirement/types';
export type { CatalogEntryValue } from '@okikio/collection/catalog/types';
export type { Contract } from '@okikio/schema/codec/types';
export type { ContractOutput } from '@okikio/schema/codec/types';
export type { EnvironmentFields } from '@okikio/env/types';
export type { EnvironmentDefinition } from '@okikio/env/types';
export type { EnvironmentRequirementField } from '@okikio/env/types';
export type { CatalogLike } from '@okikio/collection/catalog/types';
export type { EffectContext } from '@okikio/capability/effect/types';
export type { RequirementContext, RequirementInput } from '@okikio/capability/requirement/types';
export type { ResourceResolver } from '@okikio/capability/resource/types';
export type { Attributes } from '@okikio/telemetry/instrument';
export type { Observation } from '@okikio/telemetry/instrument';
export type { TraceType } from '@okikio/telemetry/instrument';
export type { Decoded } from '@okikio/schema/codec/types';
export type { CatalogBrand } from '@okikio/collection/catalog/types';
export type { CatalogSelectionBrand } from '@okikio/collection/catalog/types';
export type { EnvironmentField } from '@okikio/env/types';
export type { EnvironmentSourceInput } from '@okikio/env/types';
export type { InferEnvironmentFields } from '@okikio/env/types';
export type { EnvironmentParseResult } from '@okikio/env/types';
export type { EffectRuntime } from '@okikio/capability/effect/types';
export type { Value } from '@okikio/telemetry/types';
export type { EnvironmentFieldKind } from '@okikio/env/types';
export type { EnvironmentFieldMetadata } from '@okikio/env/types';
export type { InferEnvironmentField } from '@okikio/env/types';
export type { EnvironmentSource } from '@okikio/env/types';
export type { EnvironmentRecord } from '@okikio/env/types';
export type { EnvironmentIssue } from '@okikio/env/types';
export type { ProgressValue } from './progress.ts';
export type { resourceDependenciesType } from '@okikio/capability/resource/types';
export type { resourceEnvironmentType } from '@okikio/capability/resource/types';
export type { catalogEntryValue } from '@okikio/collection/catalog/types';
export type { catalogBrand } from '@okikio/collection/catalog/types';
export type { catalogSelectionBrand } from '@okikio/collection/catalog/types';
export type { TraceSchema } from '@okikio/telemetry/types';
export type { ObjectInput } from '@okikio/schema/types';
export type { Shape } from '@okikio/schema/types';
export type { OptionalInputKeys } from '@okikio/schema/types';
export type { JsonValue, Reader as SchemaReader } from '@okikio/schema';
export type { ValidationOptionsType } from '@okikio/schema';
