/** Types that name and define a workflow, its activities and its engine placement. @module */
import type { Contract, ContractOutput } from '@okikio/schema/codec';
import type { DefinitionEntry } from '@okikio/collection/catalog';
import type {
	Catalog,
	CatalogEntryIdentity,
	CatalogSelection,
	DefinitionInput as CatalogDefinitionInput,
} from '@okikio/collection/catalog';
import type { Context as BaseContext } from '@okikio/context';
import type { EffectDefinitions } from '@okikio/capability/effect';
import type { Definition as FailureDefinition, Occurrences as FailureOccurrences } from '@okikio/result/failure';
import type { RequirementDefinition, RequirementDocument, RequirementInput } from '@okikio/capability/requirement';
import type { ResiliencePolicy } from '@okikio/capability/resilience';

/** Static schema accepted by workflow definitions, signals, and events. */
export type WorkflowSchema<WorkflowInput = unknown, Output = WorkflowInput> = Contract<WorkflowInput, Output>;

/** Structural activity-engine identity referenced without importing the activity package. */
export interface EngineReference extends CatalogEntryIdentity {
	/** Stable discriminant for this engine value. */
	readonly kind: 'activity-engine';
}

/** Selection mode attached to one engine candidate. */
export type EngineChoiceModeType = 'required' | 'preferred' | 'allowed';

/** Structural engine candidate retained in an activity contract. */
export interface EngineChoiceReference {
	/** Stable discriminant for this engine choice value. */
	readonly kind: 'activity-engine-choice';
	/** Selection or operation mode that controls this engine choice. */
	readonly mode: EngineChoiceModeType;
	/** Engine identity associated with this engine choice. */
	readonly engine: EngineReference;
}

/** Structural ordered placement retained in an activity contract. */
export interface EnginePlacementReference {
	/** Stable discriminant for this engine placement value. */
	readonly kind: 'activity-engine-placement';
	/** Ordered structural engine choices retained without importing the activity package. */
	readonly choices: readonly EngineChoiceReference[];
}

/** One stored engine choice after a scheduler copies a definition placement. */
export interface EnginePlacementType {
	/** Stable engine definition ID used to select a compatible executor. */
	readonly engine: string;
	/** Selection mode retained from the activity contract. */
	readonly mode: EngineChoiceModeType;
}

/** Structural activity contract referenced by workflow instructions. */
export interface ActivityReference extends CatalogEntryIdentity {
	/** Stable discriminant for this activity value. */
	readonly kind: 'activity';
	/** Contract version used to distinguish incompatible activity shapes. */
	readonly version: string;
	/** Schema that validates activity input before execution. */
	readonly input: WorkflowSchema;
	/** Schema that validates successful activity output. */
	readonly result: WorkflowSchema;
	/** Expected failure definitions or data declared by this activity. */
	readonly failures: readonly FailureDefinition[];
	/** Requirements owned directly by this activity; reachable dependency requirements remain separate. */
	readonly requirements: readonly RequirementDefinition[];
	/** Ordered engine placement declaration used before attempt dispatch. */
	readonly placement: EnginePlacementReference;
	/** Static resilience policies applied at the activity lifecycle. */
	readonly resilience: readonly ResiliencePolicy[];
}

/** Structural workflow contract referenced by child-workflow instructions. */
export interface WorkflowReference extends CatalogEntryIdentity {
	/** Stable discriminant for this workflow value. */
	readonly kind: 'workflow';
	/** Contract version used to distinguish incompatible workflow shapes. */
	readonly version: string;
	/** Schema that validates workflow input before execution. */
	readonly input: WorkflowSchema;
	/** Schema that validates successful workflow output. */
	readonly result: WorkflowSchema;
	/** Expected failure definitions or data declared by this workflow. */
	readonly failures: readonly FailureDefinition[];
	/** Requirements owned directly by this workflow; reachable dependency requirements remain separate. */
	readonly requirements: readonly RequirementDefinition[];
}

/** Authoring options accepted by {@link define}. */
export interface WorkflowOptions {
	/** Stable workflow definition ID exposed in deterministic generated documentation. */
	readonly id: string;
	/** Contract version used to distinguish incompatible workflow shapes. */
	readonly version: string;
	/** Human-readable workflow purpose used by documentation and diagnostics. */
	readonly description?: string;
	/** Schema that validates workflow input before execution. */
	readonly input: WorkflowSchema;
	/** Schema that validates successful workflow output. */
	readonly result: WorkflowSchema;
	/** Expected failure definitions or data declared by this workflow. */
	readonly failures?: CatalogDefinitionInput<FailureDefinition>;
	/** Required one-way consequences this workflow program may emit. */
	readonly effects?: EffectDefinitions;
	/** Requirements owned directly by this workflow; reachable dependency requirements remain separate. */
	readonly requirements?: RequirementInput;
	/** Activity definitions this workflow is permitted to request. */
	readonly activities?: CatalogDefinitionInput<ActivityReference>;
	/** Child-workflow definitions this workflow is permitted to start. */
	readonly workflows?: CatalogDefinitionInput<WorkflowReference>;
}

/** Immutable workflow contract independent from a concrete interpreter. */
export interface WorkflowDefinition<Authoring extends WorkflowOptions = WorkflowOptions> extends WorkflowReference {
	/** Exact authored identity retained for typed catalogs and invocation. */
	readonly id: Authoring['id'];
	/** Exact authored version used by invocation and replay. */
	readonly version: Authoring['version'];
	/** Human-readable workflow purpose used by documentation and diagnostics. */
	readonly description?: string;
	/** Authoring input schema retained with its exact inferred type. */
	readonly input: Authoring['input'];
	/** Authoring result schema retained with its exact inferred type. */
	readonly result: Authoring['result'];
	/** Expected failure definitions or data declared by this workflow. */
	readonly failures: readonly DefinitionEntry<Authoring['failures']>[];
	/** Effect definitions that code in this workflow may announce. */
	readonly effects: readonly DefinitionEntry<Authoring['effects']>[];
	/** Exact activity definitions admitted by this immutable workflow contract. */
	readonly activities: readonly DefinitionEntry<Authoring['activities']>[];
	/** Exact child-workflow definitions admitted by this immutable workflow contract. */
	readonly workflows: readonly DefinitionEntry<Authoring['workflows']>[];
}

/** WorkflowInput value inferred from a workflow definition. */
export type WorkflowInput<WorkflowDefinition extends WorkflowReference> = ContractOutput<
	WorkflowDefinition['input']
>;

/** Result value inferred from a workflow definition. */
export type WorkflowResult<WorkflowDefinition extends WorkflowReference> = ContractOutput<
	WorkflowDefinition['result']
>;

/** Declared failure occurrence union inferred from a workflow definition. */
export type WorkflowFailures<WorkflowDefinition extends WorkflowReference> = FailureOccurrences<
	WorkflowDefinition['failures'][number]
>;

/** Runtime workflow context. It deliberately has no resource resolver. */
export interface WorkflowContext<Workflow extends WorkflowDefinition = WorkflowDefinition> extends BaseContext {
	/** Exact workflow definition whose deterministic program is active. */
	readonly workflow: Workflow;
	/** Request declared work. Background requests return after the effect owner accepts them. */
	readonly trigger: import('../trigger.ts').Trigger<Workflow['activities'][number] | Workflow['workflows'][number]>;
	/** Stable workflow-run identity shared across replay activations. */
	readonly runId: string;
	/** Schema-validated workflow input for this run. */
	readonly input: WorkflowInput<Workflow>;
	/** Workflow definition version recorded for deterministic replay. */
	readonly version: Workflow['version'];
	/** Wait at the pause gate inherited from the owning Task, or only check cancellation when no Task owns the run. */
	checkpoint(): Promise<void>;
}

/** Instruction annotations safe to persist or expose to operators. */
export type WorkflowAnnotations = Readonly<Record<string, string | number | boolean>>;

/** Serializable affinity requested from a registered activity engine. */
export type EngineAffinityType = Readonly<Record<string, string | number | boolean>>;

/** JSON-safe value that can be persisted as workflow history. */
export type WorkflowDurableValue =
	| null
	| boolean
	| number
	| string
	| readonly WorkflowDurableValue[]
	| Readonly<{ readonly [key: string]: WorkflowDurableValue }>;

/** Inputs accepted while creating one validated workflow context. */
export interface WorkflowContextOptions<Workflow extends WorkflowDefinition> {
	/** Exact import-safe definition bound to this workflow. */
	readonly definition: Workflow;
	/** Stable workflow-run identity used by history and deterministic child/job identity. */
	readonly runId: string;
	/** Untrusted workflow input validated against the definition before the program starts. */
	readonly input: unknown;
	/** Borrowed parent execution context for this workflow. */
	readonly ctx: BaseContext;
}

/** Named workflow catalog. */
export type WorkflowCatalog<Entries extends Readonly<Record<PropertyKey, WorkflowDefinition>>> = Catalog<
	Entries[keyof Entries],
	Entries
>;

/** Key-preserving workflow catalog selection. */
export type WorkflowSelection<
	Entry extends WorkflowDefinition,
	Entries extends Readonly<Record<PropertyKey, Entry>>,
> = CatalogSelection<Entry, Entries>;

/** JSON-safe workflow documentation. */
export interface WorkflowDocument {
	/** Stable workflow definition ID exposed in deterministic generated documentation. */
	readonly id: string;
	/** Contract version used to distinguish incompatible workflow shapes. */
	readonly version: string;
	/** Human-readable workflow purpose used by documentation and diagnostics. */
	readonly description?: string;
	/** Standard Schema vendor reported by the input contract for documentation. */
	readonly inputVendor: string;
	/** Standard Schema vendor reported by the result contract for documentation. */
	readonly resultVendor: string;
	/** Expected failure definitions or data declared by this workflow. */
	readonly failures: readonly string[];
	/** Effect definitions that code in this workflow may announce. */
	readonly effects: readonly string[];
	/** Stable IDs of activities declared by this workflow contract. */
	readonly activities: readonly string[];
	/** Stable IDs of child workflows declared by this workflow contract. */
	readonly workflows: readonly string[];
	/** Requirements owned directly by this workflow; reachable dependency requirements remain separate. */
	readonly requirements: readonly RequirementDocument[];
}
