import type { ServiceObserverDefinition } from '@okikio/telemetry/events';
import type { CatalogEntryIdentity, DefinitionInput } from '@okikio/collection/catalog';
import type {
	AnyEndpointHandlerBinding,
	EmptyEndpointHost,
	EndpointCompositionInput,
	EndpointDefinition,
	EndpointEntry,
	EndpointGroup,
	EndpointInputSlot,
	EndpointInputSource,
	EndpointMethod,
	EndpointOperation,
} from '@okikio/server/endpoint/types';
import type { EnvironmentDefinition, EnvironmentManifest } from '@okikio/env';
import type { EffectDefinition, EffectDefinitions } from '@okikio/capability/effect';
import type { MiddlewareHandler, MiddlewareInput, MiddlewarePlan } from '@okikio/server/middleware/types';
import type { ResilienceDocument, ResilienceInput, ResiliencePolicy } from '@okikio/capability/resilience';
import type { ProblemDefinition } from '@okikio/http/problem';
import type { ResponseDefinition } from '@okikio/http/response';
import type { RoutePlan } from '../http/types.ts';
import type {
	ResourceDefinition,
	ResourceDocument,
	ResourceImplementationAny,
	ResourceImplementationSet,
} from '@okikio/capability/resource';
import type { WorkflowDefinition } from '@okikio/workflow';
import type { RequirementDefinition, RequirementDocument, RequirementInput } from '@okikio/capability/requirement';

/** Static cross-cutting values contributed by a service or service policy. */
export interface ServiceContributions {
	/** Declared middleware contributions or their compiled placement plan. */
	readonly middleware?: MiddlewareInput;
	/** Authentication contracts required by the selected operation; the host supplies their evaluator. */
	readonly authentication?: DefinitionInput<CatalogEntryIdentity>;
	/** Requirements owned directly by this service contributions; reachable dependency requirements remain separate. */
	readonly requirements?: RequirementInput;
	/** One-way consequences code in this service scope may announce. */
	readonly effects?: EffectDefinitions;
	/** Resource definitions or collection available to this service contributions. */
	readonly resources?: DefinitionInput<ResourceDefinition>;
	/** Declared HTTP problem contracts or their projected IDs. */
	readonly problems?: DefinitionInput<ProblemDefinition>;
	/** Declared resilience policies; each policy retains a designated runtime owner. */
	readonly resiliency?: ResilienceInput;
}

/** Additive selector-based overlay for a subset of imported endpoints. */
export interface ServicePolicy extends CatalogEntryIdentity, ServiceContributions {
	/** Stable discriminant for this service policy value. */
	readonly kind: 'service-policy';
	/** Exact endpoint composition or selected bindings retained by this contract. */
	readonly endpoints: readonly EndpointEntry[];
}

/** Input accepted by `service.policy()`. */
export type ServicePolicyInput =
	& Readonly<{
		readonly id: string;
		readonly description?: string;
		readonly endpoints: EndpointCompositionInput;
	}>
	& ServiceContributions;

/** Service lifecycle events available to observational handlers. */
export type { ServiceObserverEventKind } from '@okikio/telemetry/events';

/** Import-safe subscription to selected service request lifecycle events. */
export type { ServiceObserverDefinition } from '@okikio/telemetry/events';

/** Credential-free service request metadata emitted by the framework-neutral runtime. Error text still requires host redaction before external export. */
export type { ServiceObserverEvent } from '@okikio/telemetry/events';

/** Runtime handler bound to one exact import-safe service observer definition. */
export type { ServiceObserverHandler } from '@okikio/telemetry/events';

/** Import-safe service definition. */
export interface ServiceDefinition<
	Id extends string = string,
	Path extends string = string,
> extends CatalogEntryIdentity, ServiceContributions {
	/** Stable discriminant for this service value. */
	readonly kind: 'service';
	/** Stable service identity used for correlation, lookup, or durable records. */
	readonly id: Id;
	/** Deterministic or canonical path associated with this service. */
	readonly path: Path;
	/** Declared environment contract or explicit host inputs; importing it does not read ambient values. */
	readonly environment?: EnvironmentDefinition;
	/** Exact endpoint composition or selected bindings retained by this contract. */
	readonly endpoints: readonly EndpointEntry[];
	/** Workflow declarations, or their IDs in manifests, contributed by this service. */
	readonly workflows: readonly WorkflowDefinition[];
	/** Additive policies that apply to exact declarations in this composition. */
	readonly policies: readonly ServicePolicy[];
	/** Observer declarations or exact host-supplied handlers; observers remain outside result authority. */
	readonly observers: readonly ServiceObserverDefinition[];
}

/** Input accepted by `service.define()`. */
export type ServiceDefinitionInput<
	Id extends string = string,
	Path extends string = string,
> =
	& Readonly<{
		readonly id: Id;
		readonly path: Path;
		readonly description?: string;
		readonly environment?: EnvironmentDefinition;
		readonly endpoints: EndpointCompositionInput;
		readonly workflows?: DefinitionInput<WorkflowDefinition>;
		readonly policies?: readonly ServicePolicy[];
		readonly observers?: readonly ServiceObserverDefinition[];
	}>
	& ServiceContributions;

/** Exact named subset of a service's imported endpoint graph. */
export interface ServiceSelection<
	Service extends ServiceDefinition = ServiceDefinition,
> extends CatalogEntryIdentity {
	/** Stable discriminant for this service selection value. */
	readonly kind: 'service-selection';
	/** Original exact service declaration from which the endpoint selection was made. */
	readonly service: Service;
	/** Exact endpoint composition or selected bindings retained by this contract. */
	readonly endpoints: readonly EndpointDefinition[];
}

/** Runtime implementation supplied separately from a service definition. */
export interface ServiceImplementation<
	Definition extends ServiceDefinition = ServiceDefinition,
	Host extends object = EmptyEndpointHost,
> {
	/** Stable discriminant for this service implementation value. */
	readonly kind: 'service-implementation';
	/** Exact import-safe definition bound to this service implementation. */
	readonly definition: Definition;
	/** Exact endpoint handler bindings supplied for this service. */
	readonly endpoints: readonly AnyEndpointHandlerBinding[];
	/** Exact middleware handler bindings supplied for this service. */
	readonly middleware: readonly MiddlewareHandler[];
	/** Resource definitions or collection available to this service implementation. */
	readonly resources: ResourceImplementationSet;
	/** Compile-time host inference slot; it is not a runtime provider instance. */
	readonly hostType?: Host;
}

/** Input accepted by `service.implement()`. */
export interface ServiceImplementationInput<Host extends object = EmptyEndpointHost> {
	/** Exact endpoint handler bindings supplied for this service. */
	readonly endpoints?: readonly (AnyEndpointHandlerBinding | readonly AnyEndpointHandlerBinding[])[];
	/** Exact middleware handler bindings supplied for this service. */
	readonly middleware?: readonly MiddlewareHandler[];
	/** Resource definitions or collection available to this service implementation. */
	readonly resources?: ResourceImplementationSet;
	/** Compile-time host inference slot; it is not a runtime provider instance. */
	readonly hostType?: Host;
}

/** One service route with full import provenance. */
export interface ServiceRoute {
	/** Stable service route identity used for correlation, lookup, or durable records. */
	readonly id: string;
	/** Exact service contract retained by this binding or selection. */
	readonly service: ServiceDefinition;
	/** Exact endpoint path contract to which this binding belongs. */
	readonly endpoint: EndpointDefinition;
	/** Child operation coordinated by this service route. */
	readonly operation: EndpointOperation;
	/** Enclosing endpoint groups retained in route order. */
	readonly groups: readonly EndpointGroup[];
	/** HTTP method selected for this operation or route. */
	readonly method: EndpointMethod;
	/** Deterministic or canonical path associated with this service route. */
	readonly path: string;
}

/** One request input selected during service compilation. */
export interface ServiceExecutionInput {
	/** Request location from which this compiled validation step reads wire values. */
	readonly source: EndpointInputSource;
	/** Schema or input declaration compiled for this particular request source. */
	readonly slot: EndpointInputSlot;
}

/**
 * Request-time work selected once during service compilation.
 *
 * This plan removes repeated discovery from the hot path. It never suppresses
 * declared validation, authentication, requirements, middleware, or resilience.
 */
export interface ServiceExecutionPlan {
	/** Declared request input slots or their compiled validation steps. */
	readonly inputs: readonly ServiceExecutionInput[];
	/** Maximum request-body bytes admitted by this runtime policy. */
	readonly bodyLimit?: number;
	/** Request timeout retained as a duration, or serialized duration text in a manifest. */
	readonly timeout?: Temporal.Duration;
	/** Prepared resilience policies applied at the request admission stage. */
	readonly admission: readonly ResiliencePolicy[];
	/** Resilience policies applied around the selected endpoint operation. */
	readonly operation: readonly ResiliencePolicy[];
}

/** Fully resolved static contract for one operation. */
export interface EffectiveServiceOperation extends ServiceRoute {
	/** Declared middleware contributions or their compiled placement plan. */
	readonly middleware: MiddlewarePlan;
	/** Authentication contracts required by the selected operation; the host supplies their evaluator. */
	readonly authentication: readonly CatalogEntryIdentity[];
	/** Requirements active for every execution of this operation. */
	readonly requirements: readonly RequirementDefinition[];
	/** Requirements reachable through declared resources and other selected definitions. */
	readonly reachableRequirements: readonly RequirementDefinition[];
	/** Required one-way consequences code in this operation may announce. */
	readonly effects: readonly EffectDefinition[];
	/** Resource definitions or collection available to this effective service operation. */
	readonly resources: readonly ResourceDefinition[];
	/** Declared HTTP problem contracts or their projected IDs. */
	readonly problems: readonly ProblemDefinition[];
	/** Declared successful response contracts or their projected IDs. */
	readonly responses: readonly ResponseDefinition[];
	/** Declared resilience policies; each policy retains a designated runtime owner. */
	readonly resiliency: readonly ResiliencePolicy[];
	/** Prepared request validation and policy work for this operation. */
	readonly execution: ServiceExecutionPlan;
	/** Exact endpoint handler selected during compilation. */
	readonly handler: AnyEndpointHandlerBinding;
}

/** Handler-free static operation contract. Prepared validation does not acquire resources. */
export type ServiceOperationContract = Omit<EffectiveServiceOperation, 'handler'>;

/** Import-safe service contract compiled without runtime bindings. */
export interface CompiledServiceDefinition<Definition extends ServiceDefinition = ServiceDefinition> {
	/** Static artifact discriminator. It cannot be passed to the runtime. */
	readonly kind: 'compiled-service-definition';
	/** Exact owner definition. */
	readonly definition: Definition;
	/** Resolved inherited contributions and prepared validation for every route. */
	readonly operations: readonly ServiceOperationContract[];
	/** JSON-safe owner projection without implementation availability assertions. */
	readonly manifest: ServiceManifest;
}

/** JSON-safe route manifest used by gateways, tests, and deployments. */
export interface ServiceRouteManifestEntry {
	/** Stable service route manifest identity used for correlation, lookup, or durable records. */
	readonly id: string;
	/** HTTP method selected for this operation or route. */
	readonly method: Uppercase<EndpointMethod>;
	/** Deterministic or canonical path associated with this service route manifest. */
	readonly path: string;
	/** Stable operation identity carried by this service route manifest. */
	readonly operationId: string;
	/** Stable endpoint identity carried by this service route manifest. */
	readonly endpointId: string;
	/** Authentication contracts required by the selected operation; the host supplies their evaluator. */
	readonly authentication: readonly string[];
	/** Requirements owned directly by this service route manifest; reachable dependency requirements remain separate. */
	readonly requirements: readonly RequirementDocument[];
	/** Requirements that can become active through this compiled route and its dependencies. */
	readonly reachableRequirements: readonly RequirementDocument[];
	/** Effect IDs code in this compiled route may announce. */
	readonly effects: readonly string[];
	/** Resource definitions or collection available to this service route manifest. */
	readonly resources: readonly string[];
	/** Declared HTTP problem contracts or their projected IDs. */
	readonly problems: readonly string[];
	/** Declared successful response contracts or their projected IDs. */
	readonly responses: readonly string[];
	/** Declared middleware contributions or their compiled placement plan. */
	readonly middleware: Readonly<Record<string, readonly string[]>>;
	/** Effective resilience policies with their runtime owner and lifecycle stage. */
	readonly resiliency: readonly ResilienceDocument[];
	/** JSON-safe prepared input locations and body/time limits for this route. */
	readonly execution: Readonly<
		{ readonly inputs: readonly EndpointInputSource[]; readonly bodyLimit?: number; readonly timeout?: string }
	>;
}

/** Deterministic compiled service manifest. */
export interface ServiceManifest {
	/** Stable service manifest identity used for correlation, lookup, or durable records. */
	readonly id: string;
	/** Deterministic or canonical path associated with this service manifest. */
	readonly path: string;
	/** Human-readable service manifest purpose used by documentation and diagnostics. */
	readonly description?: string;
	/** Authored or compiled route entries retained by this application or manifest. */
	readonly routes: readonly ServiceRouteManifestEntry[];
	/** Declared environment contract or explicit host inputs; importing it does not read ambient values. */
	readonly environment?: EnvironmentManifest;
	/** Resource definitions or collection available to this service manifest. */
	readonly resources: readonly string[];
	/** Inspectable resource dependency graph; it contains no acquired resource values. */
	readonly resourceGraph: readonly ResourceDocument[];
	/** Requirements owned directly by this service manifest; reachable dependency requirements remain separate. */
	readonly requirements: readonly RequirementDocument[];
	/** Complete requirements reachable anywhere in this compiled service. */
	readonly reachableRequirements: readonly RequirementDocument[];
	/** Distinct effect IDs reachable from compiled service operations. */
	readonly effects: readonly string[];
	/** Declared HTTP problem contracts or their projected IDs. */
	readonly problems: readonly string[];
	/** Declared successful response contracts or their projected IDs. */
	readonly responses: readonly string[];
	/** Declared middleware contributions or their compiled placement plan. */
	readonly middleware: readonly string[];
	/** Distinct resilience policy kinds used anywhere in this service. */
	readonly resiliency: readonly string[];
	/** Workflow declarations, or their IDs in manifests, contributed by this service. */
	readonly workflows: readonly string[];
	/** Observer declarations or exact host-supplied handlers; observers remain outside result authority. */
	readonly observers: readonly string[];
}

/** Compiled service ready for runtime creation and artifact generation. */
export interface CompiledService<
	Definition extends ServiceDefinition = ServiceDefinition,
	Host extends object = EmptyEndpointHost,
> {
	/** Stable discriminant for this compiled service value. */
	readonly kind: 'compiled-service';
	/** Exact import-safe definition bound to this compiled service. */
	readonly definition: Definition;
	/** Exact live behavior set bound to this compiled service. */
	readonly implementation: ServiceImplementation<Definition, Host>;
	/** Keyed child operations coordinated by this compiled service. */
	readonly operations: readonly EffectiveServiceOperation[];
	/** Prepared handler-free route metadata bound to the corresponding runtime handlers. */
	readonly routePlan: RoutePlan;
	/** Deterministic data projection for inspection, deployment and drift checks. */
	readonly manifest: ServiceManifest;
}

/** Definition or implementation value that may be attached to a compiler issue. */
export type ServiceValidationSubject =
	| CatalogEntryIdentity
	| ServiceRoute
	| AnyEndpointHandlerBinding
	| MiddlewareHandler
	| ResourceImplementationAny
	| ResiliencePolicy;

/** One compiler validation issue. */
export interface ServiceValidationIssue {
	/** Stable failure code; callers should branch on this instead of matching explanation text. */
	readonly code:
		| 'invalid-definition'
		| 'invalid-endpoint'
		| 'policy-target-outside-service'
		| 'route-conflict'
		| 'operation-id-conflict'
		| 'missing-endpoint-handler'
		| 'extraneous-endpoint-handler'
		| 'missing-middleware-handler'
		| 'extraneous-middleware-handler'
		| 'missing-resource-implementation'
		| 'resource-conflict'
		| 'invalid-resiliency'
		| 'missing-environment'
		| 'environment-conflict';
	/** Human-readable diagnostic explanation; it is not a stable program discriminator. */
	readonly message: string;
	/** Exact import-safe definition bound to this service validation issue. */
	readonly definition?: ServiceValidationSubject;
}

/** Validation result for a definition or implementation. */
export type ServiceValidationResult =
	| Readonly<{ readonly valid: true; readonly routes: readonly ServiceRoute[] }>
	| Readonly<{ readonly valid: false; readonly issues: readonly ServiceValidationIssue[] }>;
export type { RetryPolicy } from '@okikio/capability/resilience/types';
export type { DefinitionInput } from '@okikio/collection/catalog/types';
export type { CatalogEntryIdentity } from '@okikio/collection/catalog/types';
export type { RequirementInput } from '@okikio/capability/requirement/types';
export type { EffectDefinitions } from '@okikio/capability/effect/types';
export type { ResourceDefinition } from '@okikio/capability/resource/types';
export type { ProblemDefinition } from '@okikio/http/problem/types';
export type { ResilienceInput } from '@okikio/capability/resilience/types';
export type { EnvironmentDefinition } from '@okikio/env/types';
export type { WorkflowDefinition } from '@okikio/workflow/types';
export type { ResourceImplementationSet } from '@okikio/capability/resource/types';
export type { ResiliencePolicy } from '@okikio/capability/resilience/types';
export type { RequirementDefinition } from '@okikio/capability/requirement/types';
export type { EffectDefinition } from '@okikio/capability/effect/types';
export type { ResponseDefinition } from '@okikio/http/response/types';
export type { RequirementDocument } from '@okikio/capability/requirement/types';
export type { ResilienceDocument } from '@okikio/capability/resilience/types';
export type { EnvironmentManifest } from '@okikio/env/types';
export type { ResourceDocument } from '@okikio/capability/resource/types';
export type { ResourceImplementationAny } from '@okikio/capability/resource/types';
export type { RequirementContext } from '@okikio/capability/requirement/types';
export type { EffectContext } from '@okikio/capability/effect/types';
export type { Context } from '@okikio/context/types';
export type { ProblemResult } from '@okikio/http/problem/types';
export type { RequirementRuntime } from '@okikio/capability/requirement/types';
export type { EffectEmitter } from '@okikio/capability/effect/types';
export type { EnvironmentSourceInput } from '@okikio/env/types';
export type { Instrument } from '@okikio/telemetry/instrument';
export type { RequestParsingOptions } from '@okikio/http/request/types';
export type { ResourceCollection } from '@okikio/capability/resource/types';
export type { ResponseResult } from '@okikio/http/response/types';
export type { ResourceResolver } from '@okikio/capability/resource/types';
export {
	type CreateServiceOptions,
	type ServiceContextStore,
	type ServiceExecutionContext,
	type ServiceInputValues,
	type ServiceRequestCore,
	type ServiceRequestState,
	type ServiceRequestStatePatch,
	type ServiceRequestValues,
	type ServiceResilienceAdapter,
	type ServiceRuntime,
	type ServiceRuntimeAdapters,
	type ServiceRuntimeRoute,
	type ServiceStageResult,
	type ServiceValuePatch,
} from './request-types.ts';
