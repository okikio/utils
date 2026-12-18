import type { StandardSchemaV1 } from '@standard-schema/spec';
import type {
	CatalogEntryIdentity,
	CatalogEntryValue,
	DefinitionEntry,
	DefinitionInput,
	ValuedCatalogEntry,
} from '@okikio/collection/catalog';
import type { ProblemDefinition } from '@okikio/http/problem';
import type { ResponseDefinition } from '@okikio/http/response';
import type { EffectDefinitions } from '@okikio/capability/effect';
import type { RequestParsingOptions } from '@okikio/http/request';
import type { MiddlewareInput } from '@okikio/server/middleware';
import type { ResilienceInput } from '@okikio/capability/resilience';
import type { RequirementInput } from '@okikio/capability/requirement';

/** Static resource reference accepted by portable endpoint contracts. */
export type EndpointResourceDefinition<Value = unknown> = ValuedCatalogEntry<'resource', Value>;

/** Runtime value represented by one endpoint resource reference. */
export type EndpointResourceValue<Definition extends EndpointResourceDefinition> = CatalogEntryValue<Definition>;

/** HTTP methods supported by endpoint definitions. */
export type EndpointMethod = 'get' | 'post' | 'put' | 'patch' | 'delete' | 'options' | 'head';

/** Request locations understood by the endpoint compiler. */
export type EndpointInputSource = 'param' | 'query' | 'header' | 'cookie' | 'json' | 'form' | 'raw';

/** Standard Schema-compatible runtime validation contract. */
export type EndpointSchema<Input = unknown, Output = Input> = StandardSchemaV1<Input, Output>;

/** Concrete request or response example retained for generated documentation. */
export interface EndpointExample<Value = unknown> {
	/** Authored name of this entry or example in its containing catalog. */
	readonly key: string;
	/** Short explanation shown beside this operation or example in generated references. */
	readonly summary?: string;
	/** Purpose and behavior of this contract, supplied by its author. */
	readonly description?: string;
	/** Concrete example payload retained for generated documentation. */
	readonly value: Value;
}

/** Transport-specific documentation wrapped around a first-class schema. */
export interface EndpointInput<Schema extends EndpointSchema = EndpointSchema> {
	/** Discriminant used to recognize this contract without inspecting its other fields. */
	readonly kind: 'endpoint-input';
	/** Standard Schema validator and transform for the value accepted by this contract. */
	readonly schema: Schema;
	/** Purpose and behavior of this contract, supplied by its author. */
	readonly description?: string;
	/** Whether the declared request input must be present. */
	readonly required?: boolean;
	/** Declared HTTP media type for this input or response body. */
	readonly contentType?: string;
	/** Concrete authored examples retained for API documentation. */
	readonly examples?: readonly EndpointExample[];
	/** Explicit JSON Schema projection when the validator alone cannot describe the wire shape. */
	readonly jsonSchema?: unknown;
	/** Optional transport parsing policy applied before this schema validates the request value. */
	readonly parsing?: RequestParsingOptions;
}

/** Bare or documented schema accepted by one request location. */
export type EndpointInputSlot<Schema extends EndpointSchema = EndpointSchema> = Schema | EndpointInput<Schema>;

/** Flat request input locations accepted by operations and paths. */
export interface EndpointInputSlots {
	/** Schema or input declaration for path parameters. */
	readonly param?: EndpointInputSlot;
	/** Schema or input declaration for query parameters. */
	readonly query?: EndpointInputSlot;
	/** Schema or input declaration for request headers. */
	readonly header?: EndpointInputSlot;
	/** Schema or input declaration for request cookies. */
	readonly cookie?: EndpointInputSlot;
	/** Schema or input declaration for a JSON request body. */
	readonly json?: EndpointInputSlot;
	/** Schema or input declaration for form fields and files. */
	readonly form?: EndpointInputSlot;
	/** Schema or input declaration for the raw request body. */
	readonly raw?: EndpointInputSlot;
}

/** Extract the schema carried by one endpoint input slot. */
export type EndpointInputSchema<Slot> = Slot extends EndpointInput<infer Schema> ? Schema
	: Slot extends EndpointSchema ? Slot
	: never;

/** Wire/authored input values callers must provide before schema transforms. */
export type InferEndpointWireInputs<Inputs extends EndpointInputSlots> = {
	readonly [Source in keyof Inputs as Inputs[Source] extends undefined ? never : Source]: StandardSchemaV1.InferInput<
		EndpointInputSchema<NonNullable<Inputs[Source]>>
	>;
};

/** Parsed and validated output values exposed to an endpoint handler. */
export type InferEndpointInputs<Inputs extends EndpointInputSlots> = {
	readonly [Source in keyof Inputs as Inputs[Source] extends undefined ? never : Source]: StandardSchemaV1.InferOutput<
		EndpointInputSchema<NonNullable<Inputs[Source]>>
	>;
};

/** Merge path-level inputs with operation-level inputs. */
export type MergeEndpointInputs<
	Shared extends EndpointInputSlots,
	Operation extends EndpointInputSlots,
> = Omit<Shared, keyof Operation> & Operation;

/** Static cross-cutting values contributed by a group, path, or operation. */
export interface EndpointContributions {
	/** Declared middleware contributions or their compiled placement plan. */
	readonly middleware?: MiddlewareInput;
	/** Authentication contracts required by the selected operation; the host supplies their evaluator. */
	readonly authentication?: DefinitionInput<CatalogEntryIdentity>;
	/** Active requirement declarations; declaring them does not itself authorize work. */
	readonly requirements?: RequirementInput;
	/** Required one-way consequences that code in this endpoint scope may announce. */
	readonly effects?: EffectDefinitions;
	/** Resource contracts reachable through this declaration; the live host owns acquisition. */
	readonly resources?: DefinitionInput<EndpointResourceDefinition>;
	/** Declared HTTP problem contracts or their projected IDs. */
	readonly problems?: DefinitionInput<ProblemDefinition>;
	/** Declared successful response contracts or their projected IDs. */
	readonly responses?: DefinitionInput<ResponseDefinition>;
	/** Declared resilience policies; each policy retains a designated runtime owner. */
	readonly resiliency?: ResilienceInput;
}

/** Common human-facing metadata for endpoint definitions. */
export interface EndpointDocumentation {
	/** Stable operation identity used by generated clients, routing and diagnostics. */
	readonly operationId?: string;
	/** Short explanation shown beside this operation or example in generated references. */
	readonly summary?: string;
	/** Purpose and behavior of this contract, supplied by its author. */
	readonly description?: string;
	/** Documentation groups assigned to this operation. */
	readonly tags?: readonly string[];
	/** Whether generated API references should mark this operation deprecated. */
	readonly deprecated?: boolean;
	/** Whether this contract is intended for internal exposure rather than a public projection. */
	readonly internal?: boolean;
}

/** Input accepted by a method-operation definition. */
export type EndpointOperationInput =
	& Readonly<{
		readonly id: string;
		readonly method?: EndpointMethod;
		readonly rawResponse?: boolean;
	}>
	& EndpointDocumentation
	& EndpointInputSlots
	& EndpointContributions;

/** Pick only explicitly authored request-location fields from a flat endpoint input. */
export type ExplicitEndpointInputSlots<Input> = {
	readonly [
		Source in EndpointInputSource as Input extends Readonly<Record<Source, infer Slot>>
			? Exclude<Slot, undefined> extends EndpointInputSlot ? Source : never
			: never
	]: Input extends Readonly<Record<Source, infer Slot>> ? Exclude<Slot, undefined> : never;
};

/** Preserve exact authored schemas while retaining a broad shape for heterogeneous operations. */
export type PickEndpointInputSlots<Input> = Input extends EndpointOperationInput
	? EndpointOperationInput extends Input ? EndpointInputSlots : ExplicitEndpointInputSlots<Input>
	: ExplicitEndpointInputSlots<Input>;

/** Immutable path-independent method contract. */
export interface EndpointOperation<
	Method extends EndpointMethod = EndpointMethod,
	Inputs extends EndpointInputSlots = EndpointInputSlots,
	Responses extends ResponseDefinition = ResponseDefinition,
	Problems extends ProblemDefinition = ProblemDefinition,
	Resources extends EndpointResourceDefinition = EndpointResourceDefinition,
> extends
	CatalogEntryIdentity,
	EndpointDocumentation,
	Omit<EndpointContributions, 'responses' | 'problems' | 'resources'> {
	/** Discriminant used to recognize this contract without inspecting its other fields. */
	readonly kind: 'endpoint-operation';
	/** HTTP method selected for this operation or route. */
	readonly method: Method;
	/** Stable operation identity used by generated clients, routing and diagnostics. */
	readonly operationId: string;
	/** Declared request input slots or their compiled validation steps. */
	readonly inputs: Inputs;
	/** Declared successful response contracts or their projected IDs. */
	readonly responses?: DefinitionInput<Responses>;
	/** Declared HTTP problem contracts or their projected IDs. */
	readonly problems?: DefinitionInput<Problems>;
	/** Resource contracts reachable through this declaration; the live host owns acquisition. */
	readonly resources?: DefinitionInput<Resources>;
	/** Whether this operation deliberately permits a native Response instead of a declared response tuple. */
	readonly rawResponse: boolean;
}

/** Response definitions represented by one operation authoring input. */
export type EndpointOperationResponses<Input extends EndpointOperationInput> = Extract<
	DefinitionEntry<NonNullable<Input['responses']>>,
	ResponseDefinition
>;

/** Problem definitions represented by one operation authoring input. */
export type EndpointOperationProblems<Input extends EndpointOperationInput> = Extract<
	DefinitionEntry<NonNullable<Input['problems']>>,
	ProblemDefinition
>;

/** Resource definitions represented by one operation authoring input. */
export type EndpointOperationResources<Input extends EndpointOperationInput> = Extract<
	DefinitionEntry<NonNullable<Input['resources']>>,
	EndpointResourceDefinition
>;

/** Fully inferred operation type produced from one authoring input. */
export type DefinedEndpointOperation<
	Method extends EndpointMethod,
	Input extends EndpointOperationInput,
> = EndpointOperation<
	Method,
	PickEndpointInputSlots<Input>,
	EndpointOperationResponses<Input>,
	EndpointOperationProblems<Input>,
	EndpointOperationResources<Input>
>;

/** Input accepted by a multi-method endpoint path. */
export type EndpointDefinitionInput<
	Path extends string = string,
	Operations extends readonly EndpointOperation[] = readonly EndpointOperation[],
> =
	& Readonly<{
		readonly id: string;
		readonly path: Path;
		readonly operations: Operations;
	}>
	& Omit<EndpointDocumentation, 'operationId'>
	& EndpointInputSlots
	& Omit<EndpointContributions, 'responses'>;

/** Immutable path contract containing one or more method operations. */
export interface EndpointDefinition<
	Path extends string = string,
	SharedInput extends EndpointInputSlots = EndpointInputSlots,
	Operations extends readonly EndpointOperation[] = readonly EndpointOperation[],
	Resources extends EndpointResourceDefinition = EndpointResourceDefinition,
	Problems extends ProblemDefinition = ProblemDefinition,
> extends
	CatalogEntryIdentity,
	Omit<EndpointDocumentation, 'operationId'>,
	Omit<EndpointContributions, 'responses' | 'resources' | 'problems'> {
	/** Discriminant used to recognize this contract without inspecting its other fields. */
	readonly kind: 'endpoint';
	/** Declared route pathname or prefix; path parameters retain the endpoint grammar. */
	readonly path: Path;
	/** Declared request input slots or their compiled validation steps. */
	readonly inputs: SharedInput;
	/** Method operations retained in this endpoint path. */
	readonly operations: Operations;
	/** Resource contracts reachable through this declaration; the live host owns acquisition. */
	readonly resources?: DefinitionInput<Resources>;
	/** Declared HTTP problem contracts or their projected IDs. */
	readonly problems?: DefinitionInput<Problems>;
}

/** Resource definitions represented by one endpoint path authoring input. */
export type EndpointDefinitionResources<Input extends EndpointContributions> = Extract<
	DefinitionEntry<NonNullable<Input['resources']>>,
	EndpointResourceDefinition
>;

/** Problem definitions represented by one endpoint path authoring input. */
export type EndpointDefinitionProblems<Input extends EndpointContributions> = Extract<
	DefinitionEntry<NonNullable<Input['problems']>>,
	ProblemDefinition
>;

/** Complete single-method endpoint authoring input. */
export type SingleMethodEndpointInput<
	Path extends string = string,
> =
	& Readonly<{ readonly id: string; readonly path: Path; readonly rawResponse?: boolean }>
	& EndpointDocumentation
	& EndpointInputSlots
	& EndpointContributions;

/** One concrete endpoint, group, or group selection accepted by composition. */
export type EndpointEntry = EndpointDefinition | EndpointGroup | EndpointGroupSelection;

/** Recursive endpoint composition input accepted by groups, services, and gateways. */
export type EndpointCompositionInput = EndpointEntry | readonly EndpointCompositionInput[];

/** Named or direct endpoint-group members. */
export type EndpointGroupMembers =
	| Readonly<Record<string, EndpointEntry>>
	| EndpointCompositionInput;

/** Input accepted by an endpoint group. */
export type EndpointGroupInput<
	Path extends string = string,
	Members extends EndpointGroupMembers = EndpointGroupMembers,
> =
	& Readonly<{
		readonly id: string;
		readonly path: Path;
		readonly endpoints: Members;
	}>
	& Omit<EndpointDocumentation, 'operationId'>
	& Omit<EndpointContributions, 'responses'>;

/** Static endpoint group with a shared path prefix and contributions. */
export interface EndpointGroup<
	Path extends string = string,
	Entries extends Readonly<Record<string, EndpointEntry>> | undefined =
		| Readonly<Record<string, EndpointEntry>>
		| undefined,
> extends CatalogEntryIdentity, Omit<EndpointDocumentation, 'operationId'>, Omit<EndpointContributions, 'responses'> {
	/** Discriminant used to recognize this contract without inspecting its other fields. */
	readonly kind: 'endpoint-group';
	/** Declared route pathname or prefix; path parameters retain the endpoint grammar. */
	readonly path: Path;
	/** Exact endpoint composition or selected bindings retained by this contract. */
	readonly endpoints: readonly EndpointEntry[];
	/** Named exact entries retained by this group. */
	readonly entries?: Entries;
}

/** Key-preserving immutable selection from a named endpoint group. */
export interface EndpointGroupSelection<
	Group extends EndpointGroup = EndpointGroup,
	Entries extends Readonly<Record<string, EndpointEntry>> = Readonly<Record<string, EndpointEntry>>,
> extends CatalogEntryIdentity {
	/** Discriminant used to recognize this contract without inspecting its other fields. */
	readonly kind: 'endpoint-group-selection';
	/** Original declaration from which this selection was made. */
	readonly source: Group;
	/** Authored entry names retained by this selection. */
	readonly keys: readonly (keyof Entries & string)[];
	/** Exact endpoint composition or selected bindings retained by this contract. */
	readonly endpoints: readonly EndpointEntry[];
}

/** One deterministic endpoint validation issue. */
export interface EndpointValidationIssue {
	/** Stable failure code; callers should branch on this instead of matching explanation text. */
	readonly code:
		| 'invalid-id'
		| 'invalid-path'
		| 'missing-operation'
		| 'missing-result'
		| 'duplicate-method'
		| 'duplicate-id'
		| 'duplicate-operation-id'
		| 'body-method-conflict'
		| 'raw-body-conflict'
		| 'missing-path-schema'
		| 'ambiguous-route';
	/** Human-readable diagnostic explanation; it is not a stable program discriminator. */
	readonly message: string;
	/** Exact endpoint declaration associated with this validation issue, when available. */
	readonly definition?: EndpointEntry | EndpointOperation;
}

/** Deterministic endpoint validation result. */
export type EndpointValidationResult =
	| Readonly<{ readonly valid: true; readonly endpoints: readonly EndpointDefinition[] }>
	| Readonly<{ readonly valid: false; readonly issues: readonly EndpointValidationIssue[] }>;

/** JSON-safe operation projection. */
export interface EndpointOperationDocument {
	/** Stable declaration identity used for exact lookup and diagnostic correlation. */
	readonly id: string;
	/** HTTP method selected for this operation or route. */
	readonly method: EndpointMethod;
	/** Stable operation identity used by generated clients, routing and diagnostics. */
	readonly operationId: string;
	/** Short explanation shown beside this operation or example in generated references. */
	readonly summary?: string;
	/** Purpose and behavior of this contract, supplied by its author. */
	readonly description?: string;
	/** Documentation groups assigned to this operation. */
	readonly tags: readonly string[];
	/** Whether generated API references should mark this operation deprecated. */
	readonly deprecated: boolean;
	/** Whether this contract is intended for internal exposure rather than a public projection. */
	readonly internal: boolean;
	/** Declared request input slots or their compiled validation steps. */
	readonly inputs: readonly EndpointInputSource[];
	/** Declared successful response contracts or their projected IDs. */
	readonly responses: readonly string[];
	/** Declared HTTP problem contracts or their projected IDs. */
	readonly problems: readonly string[];
	/** Resource contracts reachable through this declaration; the live host owns acquisition. */
	readonly resources: readonly string[];
	/** Effect IDs declared by the effective endpoint path and operation. */
	readonly effects: readonly string[];
}

/** JSON-safe endpoint projection with fully composed path. */
export interface EndpointDocument {
	/** Stable declaration identity used for exact lookup and diagnostic correlation. */
	readonly id: string;
	/** Declared route pathname or prefix; path parameters retain the endpoint grammar. */
	readonly path: string;
	/** Enclosing endpoint group identities retained in the projected path. */
	readonly groupIds: readonly string[];
	/** Method operations retained in this endpoint path. */
	readonly operations: readonly EndpointOperationDocument[];
}
export type { HandlerMap } from './handler.ts';
export type { EndpointHandlerInput } from './handler.ts';
export type { ValuedCatalogEntry } from '@okikio/collection/catalog/types';
export type { CatalogEntryValue } from '@okikio/collection/catalog/types';
export type { RequestParsingOptions } from '@okikio/http/request/types';
export type { DefinitionInput } from '@okikio/collection/catalog/types';
export type { CatalogEntryIdentity } from '@okikio/collection/catalog/types';
export type { RequirementInput } from '@okikio/capability/requirement/types';
export type { EffectDefinitions } from '@okikio/capability/effect/types';
export type { ProblemDefinition } from '@okikio/http/problem/types';
export type { ResponseDefinition } from '@okikio/http/response/types';
export type { ResilienceInput } from '@okikio/capability/resilience/types';
export type { DefinitionEntry } from '@okikio/collection/catalog/types';
export type { EffectContext } from '@okikio/capability/effect/types';
export type { Context } from '@okikio/context/types';
export type { ResponseResult } from '@okikio/http/response/types';
export type { ProblemResult } from '@okikio/http/problem/types';
export type { EndpointHandlerEntry } from './handler.ts';
export {
	type AnyEndpointHandler,
	type AnyEndpointHandlerBinding,
	type EmptyEndpointHost,
	type EndpointContext,
	type EndpointHandler,
	type EndpointHandlerBinding,
	type EndpointHandlerContext,
	type EndpointHandlerResult,
	type EndpointHandlerSet,
	type EndpointRequestValues,
	type EndpointResourceResolver,
	type EndpointResources,
	type EndpointRuntimeInputValues,
	type ErasedEndpointHandlerContext,
	type OperationProblem,
	type OperationResource,
	type OperationResponse,
	type PathResource,
} from './handlers.ts';
