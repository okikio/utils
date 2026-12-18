import type { ServiceObserverHandler } from '@okikio/telemetry/events';
import type { CatalogEntryIdentity } from '@okikio/collection/catalog';
import type {
	EmptyEndpointHost,
	EndpointRequestValues,
	EndpointRuntimeInputValues,
} from '@okikio/server/endpoint/types';
import type { Context } from '@okikio/context';
import type { EffectContext, EffectEmitter } from '@okikio/capability/effect';
import type { MiddlewareContextDefinition, MiddlewareContextValue } from '@okikio/server/middleware/types';
import type { ResiliencePolicy } from '@okikio/capability/resilience';
import type { ProblemResult } from '@okikio/http/problem';
import type { ResponseResult } from '@okikio/http/response';
import type { RequestParsingOptions } from '@okikio/http/request';
import type { ResourceCollection, ResourceResolver } from '@okikio/capability/resource';
import type { RequirementContext, RequirementDefinition, RequirementRuntime } from '@okikio/capability/requirement';
import { type EffectiveServiceOperation } from './types.ts';

/**
 * Empty base contract for application-owned values added during one service request.
 *
 * Applications extend this type with exact provider-neutral fields. The generic
 * server reserves no authentication, actor, organization, or policy-state keys.
 */
export type ServiceRequestValues = EndpointRequestValues;

/** Execution context used by service handlers after effect and requirement scopes are attached. */
export type ServiceExecutionContext = RequirementContext<EffectContext<Context>>;

/** Validated values grouped by HTTP request location. */
export type ServiceInputValues = EndpointRuntimeInputValues;

/**
 * Fixed request state plus provider-neutral values contributed by runtime adapters.
 *
 * Request values remain partial while ordered adapters add them. Adapters cannot
 * replace framework-owned fields such as the Request, host, inputs, resources,
 * execution context, or compiled operation.
 */
export type ServiceRequestCore<Host extends object> = Readonly<{
	/** Request payload carried by this service request state. */
	readonly request: Request;
	readonly host: Host;
	/** Borrowed parent execution context for this service request state. */
	readonly ctx: ServiceExecutionContext;
	/** Input carried by this service request state. */
	readonly input: ServiceInputValues;
	/** Context-bound resolver for resources reachable by this operation. */
	readonly resources: ResourceResolver;
	readonly values: ServiceContextStore;
	/** Child operation coordinated by this service request state. */
	readonly operation: EffectiveServiceOperation;
}>;

/**
 * Fixed request state plus provider-neutral values contributed by runtime adapters.
 *
 * Request values remain partial while ordered adapters add them. Adapters cannot
 * replace framework-owned fields such as the Request, host, inputs, resources,
 * execution context, or compiled operation.
 */
export type ServiceValuePatch<Values extends ServiceRequestValues = ServiceRequestValues> = Readonly<
	{
		readonly [Key in keyof Values]?: Exclude<Values[Key], undefined>;
	}
>;

/** Immutable request state that prevents adapter patches from replacing framework-owned fields. */
export type ServiceRequestState<
	Host extends object = EmptyEndpointHost,
	Values extends ServiceRequestValues = ServiceRequestValues,
> = Readonly<ServiceRequestCore<Host> & Omit<ServiceValuePatch<Values>, keyof ServiceRequestCore<Host>>>;

/** Request-value patch returned by a runtime adapter after successful evaluation. */
export type ServiceRequestStatePatch<Values extends ServiceRequestValues = ServiceRequestValues> = ServiceValuePatch<
	Values
>;

/**
 * Runtime adapter for resilience policies not implemented by the generic server.
 *
 * The server owns timeout and body-limit behavior. Idempotency, rate limiting,
 * bulkheads, retries, and circuit breakers require an explicit runtime adapter.
 */
export interface ServiceResilienceAdapter<
	Host extends object = EmptyEndpointHost,
	Values extends ServiceRequestValues = ServiceRequestValues,
> {
	/** Return whether this adapter implements the exact declared resilience policy. */
	supports(policy: ResiliencePolicy): boolean;
	/** Run the adapter-owned policies for one lifecycle stage. */
	run(
		policies: readonly ResiliencePolicy[],
		state: ServiceRequestState<Host, Values>,
		next: () => Promise<ServiceStageResult>,
	): Promise<ServiceStageResult>;
}

/** Runtime adapters supplied by the application composition root. */
export interface ServiceRuntimeAdapters<
	Host extends object = EmptyEndpointHost,
	Values extends ServiceRequestValues = ServiceRequestValues,
> {
	/** Host-owned evaluation of the declared authentication contracts before forwarding or operation admission. */
	readonly authenticate?: (
		requirements: readonly CatalogEntryIdentity[],
		state: ServiceRequestState<Host, Values>,
	) => Promise<ServiceRequestStatePatch<Values> | ProblemResult | void>;
	/** Active requirement interpreters. Unknown families reject unless this runtime explicitly selects `ignore`. */
	readonly requirements?: RequirementRuntime;
	/** Optional emitter used only when runtime code announces a declared effect. */
	readonly effect?: EffectEmitter;
	/** Adapter for resilience policies that the generic server cannot execute itself. */
	readonly resilience?: ServiceResilienceAdapter<Host, Values>;
}

/** Direct-identity context store used by middleware and runtime adapters. */
export interface ServiceContextStore {
	/** Test whether this exact context definition has a stored request value. */
	has<Definition extends MiddlewareContextDefinition>(definition: Definition): boolean;
	/** Get one addressable value under this service context store contract. */
	get<Definition extends MiddlewareContextDefinition>(definition: Definition): MiddlewareContextValue<Definition>;
	/** Store a value under the exact context definition so later declared middleware can retrieve it. */
	set<Definition extends MiddlewareContextDefinition>(
		definition: Definition,
		value: MiddlewareContextValue<Definition>,
	): void;
}

/** Options used to create a live framework-neutral service runtime. */
export interface CreateServiceOptions<
	Host extends object = EmptyEndpointHost,
	Values extends ServiceRequestValues = ServiceRequestValues,
> {
	/** Declared environment contract or explicit host inputs; importing it does not read ambient values. */
	readonly environment?: Readonly<Record<string, unknown>>;
	/** Raw configuration admitted lazily by each owning resource; mutually exclusive with environment. */
	readonly source?: import('@okikio/env').EnvironmentSourceInput;
	/** Application-owned host values supplied by the composition root. */
	readonly host: Host;
	/** Host-supplied authentication, requirement or transport capabilities; no provider is chosen implicitly. */
	readonly adapters?: ServiceRuntimeAdapters<Host, Values>;
	/** Add domain-specific runtime views after validation and active admission requirements. */
	readonly requirementContext?: (
		ctx: ServiceExecutionContext,
		state: ServiceRequestState<Host, Values>,
		reachable: readonly RequirementDefinition[],
	) => ServiceExecutionContext;
	/** Optional request instrumentation inherited by service and request contexts. */
	readonly instrument?: import('@okikio/telemetry/instrument').Instrument;
	/** Bounded wire parsing policy and limit overrides for this runtime. */
	readonly requestParsing?: RequestParsingOptions;
	/** Exact observer handlers required by observer definitions imported by this service. */
	readonly observers?: readonly ServiceObserverHandler[];
	/** Stable request identity carried by this create service. */
	readonly requestId?: (request: Request) => string;
	/** Stable trace identity carried by this create service. */
	readonly traceId?: (request: Request) => string | undefined;
}

/** Route exposed by one live compiled service runtime. */
export interface ServiceRuntimeRoute {
	/** HTTP method registered for this exact compiled operation. */
	readonly method: string;
	/** Canonical route template registered for this exact compiled operation. */
	readonly path: string;
	/** Execute this exact operation without asking another router to resolve it again. */
	readonly handler: (request: Request) => Response | Promise<Response>;
}

/**
 * Live service runtime owned by one transport host.
 *
 * The runtime owns service resources and request contexts, not the network
 * listener. Hosts expose `fetch` through Deno, Node, an edge adapter, or
 * another HTTP transport and dispose this runtime when that host shuts down.
 */
export interface ServiceRuntime extends AsyncDisposable {
	/** Exact compiled routes in canonical adapter-registration order. */
	readonly routes: readonly ServiceRuntimeRoute[];
	/** Framework-neutral Fetch entry point for the compiled service. */
	readonly fetch: (request: Request) => Response | Promise<Response>;
	/** Resource definitions or collection available to this service. */
	readonly resources: ResourceCollection;
}

/** Result returned by a middleware or runtime-adapter stage. */
export type ServiceStageResult =
	| ResponseResult
	| ProblemResult
	| Response
	| void;
