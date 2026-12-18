import type { ProblemDefinition, ProblemResult } from '@okikio/http/problem';
import type { ResponseDefinition, ResponseResult } from '@okikio/http/response';
import type { Context } from '@okikio/context';
import type { EffectContext } from '@okikio/capability/effect';
import {
	type EndpointDefinition,
	type EndpointInputSlots,
	type EndpointInputSource,
	type EndpointMethod,
	type EndpointOperation,
	type EndpointResourceDefinition,
	type EndpointResourceValue,
	type InferEndpointInputs,
	type MergeEndpointInputs,
} from './types.ts';

/** Resource definition union retained by an operation. */
export type OperationResource<Operation extends EndpointOperation> = Operation extends
	EndpointOperation<EndpointMethod, EndpointInputSlots, ResponseDefinition, ProblemDefinition, infer Resource>
	? Resource
	: never;

/** Resource definition union retained by an endpoint path. */
export type PathResource<Endpoint extends EndpointDefinition> = Endpoint extends
	EndpointDefinition<string, EndpointInputSlots, readonly EndpointOperation[], infer Resource, ProblemDefinition>
	? Resource
	: never;

/** Effective resource definitions available to an endpoint handler. */
export type EndpointResources<
	Endpoint extends EndpointDefinition,
	Operation extends EndpointOperation,
> = PathResource<Endpoint> | OperationResource<Operation>;

/** Resolver constrained to resources declared by the effective operation. */
export interface EndpointResourceResolver<Allowed extends EndpointResourceDefinition = EndpointResourceDefinition> {
	/** Test whether the exact declared resource is available in this resolver. */
	has<Definition extends Allowed>(definition: Definition): boolean;
	/** Borrow an allowed resource from its live owner; acquisition failures reject the returned promise. */
	get<Definition extends Allowed>(definition: Definition): Promise<EndpointResourceValue<Definition>>;
}

/** Request execution context propagated by the owning host. */
export type EndpointContext = EffectContext<Context>;

/**
 * Empty base contract for application-owned values added during request execution.
 *
 * Applications extend this type with exact provider-neutral values such as a
 * session, principal, membership, tenant, or authorization snapshot. The
 * endpoint package does not reserve domain field names.
 */
export type EndpointRequestValues = Readonly<Record<never, never>>;

/** Empty host value used when an endpoint handler does not require host state. */
export type EmptyEndpointHost = Readonly<Record<never, never>>;

/**
 * Portable handler context specialized by a service runtime adapter.
 *
 * Request values are intersected with the fixed HTTP context instead of being
 * reduced to a hard-coded field list. A domain package can therefore add
 * provider-neutral values such as `session`, `identity`, or `membership` and
 * keep those exact types from authentication through the endpoint handler.
 */
export type EndpointHandlerContext<
	Endpoint extends EndpointDefinition = EndpointDefinition,
	Operation extends EndpointOperation = EndpointOperation,
	Host extends object = EmptyEndpointHost,
	Values extends EndpointRequestValues = EndpointRequestValues,
> = Readonly<
	{
		readonly request: Request;
		readonly host: Host;
		readonly input: InferEndpointInputs<MergeEndpointInputs<Endpoint['inputs'], Operation['inputs']>>;
		readonly resources: EndpointResourceResolver<EndpointResources<Endpoint, Operation>>;
		readonly ctx: EndpointContext;
	} & Values
>;

/** Response definition union retained by an operation. */
export type OperationResponse<Operation extends EndpointOperation> = Operation extends EndpointOperation<
	EndpointMethod,
	EndpointInputSlots,
	infer ResponseDefinition_,
	ProblemDefinition,
	EndpointResourceDefinition
> ? ResponseDefinition_
	: never;

/** Problem definition union retained by an operation. */
export type OperationProblem<Operation extends EndpointOperation> = Operation extends EndpointOperation<
	EndpointMethod,
	EndpointInputSlots,
	ResponseDefinition,
	infer ProblemDefinition_,
	EndpointResourceDefinition
> ? ProblemDefinition_
	: never;

/** Declared result union for one endpoint operation. */
export type EndpointHandlerResult<Operation extends EndpointOperation> =
	| ResponseResult<OperationResponse<Operation>>
	| ProblemResult<OperationProblem<Operation>>
	| (Operation['rawResponse'] extends true ? Response : never);

/** Handler function for one exact endpoint operation. */
export type EndpointHandler<
	Endpoint extends EndpointDefinition,
	Operation extends EndpointOperation,
	Host extends object = EmptyEndpointHost,
	Values extends EndpointRequestValues = EndpointRequestValues,
> = (
	context: EndpointHandlerContext<Endpoint, Operation, Host, Values>,
) => EndpointHandlerResult<Operation> | Promise<EndpointHandlerResult<Operation>>;

/** Direct binding between imported endpoint/operation values and behavior. */
export interface EndpointHandlerBinding<
	Endpoint extends EndpointDefinition = EndpointDefinition,
	Operation extends EndpointOperation = EndpointOperation,
	Host extends object = EmptyEndpointHost,
	Values extends EndpointRequestValues = EndpointRequestValues,
> {
	/** Discriminant used to recognize this contract without inspecting its other fields. */
	readonly kind: 'endpoint-handler';
	/** Exact endpoint path contract to which this binding belongs. */
	readonly endpoint: Endpoint;
	/** Exact method-operation contract selected within the endpoint. */
	readonly operation: Operation;
	/** Runtime behavior bound to the exact declaration; the host supplies its request lifetime. */
	readonly handle: EndpointHandler<Endpoint, Operation, Host, Values>;
}

/** Values retained after request-location parsing but before handler specialization. */
export type EndpointRuntimeInputValues = Readonly<
	Partial<
		Record<
			EndpointInputSource,
			unknown
		>
	>
>;

/** Runtime context shape shared by heterogeneous compiled handler collections. */
export interface ErasedEndpointHandlerContext {
	/** Web Request borrowed for this operation; body ownership follows the enclosing transport contract. */
	readonly request: Request;
	/** Application-owned host values supplied by the composition root. */
	readonly host: object;
	/** Validated request values retained in the heterogeneous handler binding view. */
	readonly input: EndpointRuntimeInputValues;
	/** Borrowed resolver for the selected operation resources; the host owns their cleanup. */
	readonly resources: EndpointResourceResolver;
	/** Execution context borrowed from the request lifetime owner for cancellation, timing and effects. */
	readonly ctx: EndpointContext;
}

/**
 * Callable shape used to retain differently specialized endpoint handlers in one
 * compiled collection.
 *
 * The method-signature extraction intentionally makes the parameter bivariant.
 * Each handler remains exact at `handler()` authoring sites, while heterogeneous
 * service composition can retain those handlers without replacing their known
 * context with `any`, `unknown`, or a `never` cast. The service compiler still
 * invokes a binding only for its exact endpoint and operation identities.
 */
export type AnyEndpointHandler = {
	bivarianceHack(
		context: ErasedEndpointHandlerContext,
	): EndpointHandlerResult<EndpointOperation> | Promise<EndpointHandlerResult<EndpointOperation>>;
}['bivarianceHack'];

/** Runtime-erased endpoint binding used by heterogeneous composition utilities. */
export interface AnyEndpointHandlerBinding {
	/** Discriminant used to recognize this contract without inspecting its other fields. */
	readonly kind: 'endpoint-handler';
	/** Exact endpoint path contract to which this binding belongs. */
	readonly endpoint: EndpointDefinition;
	/** Exact method-operation contract selected within the endpoint. */
	readonly operation: EndpointOperation;
	/** Runtime behavior bound to the exact declaration; the host supplies its request lifetime. */
	readonly handle: AnyEndpointHandler;
}

/** Complete handler set for a multi-method endpoint. */
export interface EndpointHandlerSet<
	Endpoint extends EndpointDefinition = EndpointDefinition,
	Bindings extends readonly AnyEndpointHandlerBinding[] = readonly AnyEndpointHandlerBinding[],
> {
	/** Discriminant used to recognize this contract without inspecting its other fields. */
	readonly kind: 'endpoint-handlers';
	/** Exact endpoint path contract to which this binding belongs. */
	readonly endpoint: Endpoint;
	/** Runtime handlers bound to the exact operations of this endpoint. */
	readonly bindings: Bindings;
}
