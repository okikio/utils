/** Check runtime adapters and observers, and resolve the concrete resources that a service request may use. @module */
import * as catalog from '@okikio/collection/catalog';
import * as endpoint from '@okikio/server/endpoint';
import type { MiddlewareDefinition, MiddlewareResourceResolver } from '@okikio/server/middleware';
import type { ResourceCollection, ResourceDefinition } from '@okikio/capability/resource';
import type {
	CompiledService,
	EffectiveServiceOperation,
	ServiceExecutionContext,
	ServiceObserverDefinition,
	ServiceObserverHandler,
	ServiceRequestValues,
	ServiceRuntimeAdapters,
} from './types.ts';

/** Definition-only envelopes belong to one runtime; request authority is never cached here. @internal */
export interface ResourceEnvelopesType {
	readonly operations: WeakMap<EffectiveServiceOperation, ReadonlySet<ResourceDefinition>>;
	readonly middleware: WeakMap<MiddlewareDefinition, ReadonlySet<ResourceDefinition>>;
}

/**
 * Snapshot the compiled resource graph once before acquiring service ownership.
 *
 * Exact object identity selects each envelope. Compilation fixes these declarations;
 * neither a string ID nor Object.freeze() on arbitrary caller input proves identity
 * or authority. Keeping the maps local to create() also prevents one runtime from
 * retaining another runtime's graph. Resolvers still borrow the current request ctx.
 *
 * @internal
 */
export function prepareResourceEnvelopes(operations: readonly EffectiveServiceOperation[]): ResourceEnvelopesType {
	const result: ResourceEnvelopesType = { operations: new WeakMap(), middleware: new WeakMap() };
	for (const operation of operations) {
		result.operations.set(operation, new Set(operation.resources));
		for (const definitions of Object.values(operation.middleware)) {
			for (const definition of definitions) {
				if (!result.middleware.has(definition)) {
					result.middleware.set(definition, new Set(resourceClosure(definition.resources)));
				}
			}
		}
	}
	return result;
}

/** Error raised when a compiled service is missing a required runtime adapter. */
export class ServiceRuntimeConfigurationError extends Error {
	/** Explain a missing or incompatible host capability before accepting live requests. */
	constructor(message: string) {
		super(message);
		this.name = 'ServiceRuntimeConfigurationError';
	}
}

/** Index exact observer handlers and reject definitions that cannot be observed at runtime. @internal */
export function observerIndex(
	definitions: readonly ServiceObserverDefinition[],
	handlers: readonly ServiceObserverHandler[],
): ReadonlyMap<ServiceObserverDefinition, ServiceObserverHandler> {
	const expected = new Set(definitions);
	const result = new Map<ServiceObserverDefinition, ServiceObserverHandler>();
	for (const handler of handlers) {
		if (!expected.has(handler.definition)) {
			throw new ServiceRuntimeConfigurationError(
				`Observer ${JSON.stringify(handler.definition.id)} is not imported by this service.`,
			);
		}
		if (result.has(handler.definition)) {
			throw new ServiceRuntimeConfigurationError(
				`Observer ${JSON.stringify(handler.definition.id)} has more than one runtime handler.`,
			);
		}
		result.set(handler.definition, handler);
	}
	for (const definition of definitions) {
		if (!result.has(definition)) {
			throw new ServiceRuntimeConfigurationError(
				`Observer ${JSON.stringify(definition.id)} has no runtime handler.`,
			);
		}
	}
	return result;
}

/**
 * Require a concrete dependency-bearing resource definition before checking request acquisition authority.
 *
 * @internal
 */
function requireConcreteResource(
	definition: endpoint.EndpointResourceDefinition,
): ResourceDefinition {
	if (!isConcreteResource(definition)) {
		throw new ServiceRuntimeConfigurationError(
			`Resource reference ${JSON.stringify(definition.id)} is not a concrete @okikio/resource definition.`,
		);
	}
	return definition;
}

/**
 * Recognize a concrete Resource declaration; a catalog ID without dependency metadata cannot be resolved here.
 *
 * @internal
 */
function isConcreteResource(
	definition: endpoint.EndpointResourceDefinition,
): definition is ResourceDefinition {
	return definition.kind === 'resource' &&
		'dependencies' in definition &&
		typeof (definition as { readonly dependencies?: unknown }).dependencies === 'object' &&
		(definition as { readonly dependencies?: unknown }).dependencies !== null;
}

/**
 * Restrict resource access to the effective operation envelope.
 *
 * The collection owns lazy acquisition and cleanup. This request-local view
 * borrows that collection but rejects definitions outside the compiled allow set
 * before it can acquire a provider.
 *
 * @internal
 */
export function createResourceResolver(
	collection: ResourceCollection,
	allowed: ReadonlySet<ResourceDefinition>,
	ctx: ServiceExecutionContext,
): endpoint.EndpointResourceResolver & MiddlewareResourceResolver {
	return Object.freeze({
		/**
		 * Test declared resource coverage inside this request envelope without acquiring the provider.
		 *
		 * @internal
		 */
		has<Definition extends endpoint.EndpointResourceDefinition>(definition: Definition): boolean {
			return isConcreteResource(definition) && allowed.has(definition) && collection.has(definition);
		},
		/**
		 * Reject out-of-envelope definitions before asking the collection to acquire under this request context.
		 *
		 * @internal
		 */
		async get<Definition extends endpoint.EndpointResourceDefinition>(
			definition: Definition,
		): Promise<endpoint.EndpointResourceValue<Definition>> {
			const concrete = requireConcreteResource(definition);
			if (!allowed.has(concrete)) {
				throw new TypeError(`Resource ${JSON.stringify(concrete.id)} is outside the effective operation envelope.`);
			}
			return await collection.get(ctx, concrete) as endpoint.EndpointResourceValue<Definition>;
		},
	});
}

/**
 * Build the compiled middleware's dependency envelope once using exact definitions, dependencies first.
 * Compilation has already rejected resource cycles and conflicting identity.
 *
 * @internal
 */
function resourceClosure(input: MiddlewareDefinition['resources']): ResourceDefinition[] {
	if (input === undefined) return [];
	const roots = catalog.values(input).map(requireConcreteResource);
	const result: ResourceDefinition[] = [];
	const seen = new Set<ResourceDefinition>();
	const visit = (definition: ResourceDefinition): void => {
		if (seen.has(definition)) return;
		seen.add(definition);
		for (const dependency of Object.values(definition.dependencies)) visit(dependency);
		result.push(definition);
	};
	for (const root of roots) visit(root);
	return result;
}

/**
 * Reject missing authentication, requirement-family, or resilience capabilities before serving traffic.
 * Timeout and body-limit policies run inside this runtime and need no external adapter.
 *
 * @internal
 */
export function validateRuntimeAdapters<Host extends object, Values extends ServiceRequestValues>(
	compiled: CompiledService,
	adapters: ServiceRuntimeAdapters<Host, Values> | undefined,
): void {
	const required = [
		[
			'authentication',
			compiled.operations.some((operation) => operation.authentication.length > 0),
			adapters?.authenticate,
		],
	] as const;
	for (const [name, needed, runtime] of required) {
		if (needed && runtime === undefined) {
			throw new ServiceRuntimeConfigurationError(`Service requires a ${name} runtime.`);
		}
	}

	const activeFamilies = [
		...new Set(compiled.operations.flatMap((operation) => operation.requirements.map((entry) => entry.family))),
	];
	const requirementRuntime = adapters?.requirements;
	if (activeFamilies.length > 0 && requirementRuntime === undefined) {
		throw new ServiceRuntimeConfigurationError(
			`Service requires requirement interpreters for: ${activeFamilies.join(', ')}.`,
		);
	}
	if (requirementRuntime?.unknown !== 'ignore') {
		for (const family of activeFamilies) {
			if (requirementRuntime?.interpreters[family] === undefined) {
				throw new ServiceRuntimeConfigurationError(
					`Service has no interpreter for active requirement family ${JSON.stringify(family)}.`,
				);
			}
		}
	}
	const adapterPolicies = [
		...new Set(
			compiled.operations.flatMap((operation) =>
				operation.resiliency.filter((policy) => policy.type !== 'timeout' && policy.type !== 'body-limit')
			),
		),
	];
	if (adapterPolicies.length === 0) return;
	const runtime = adapters?.resilience;
	if (runtime === undefined) {
		throw new ServiceRuntimeConfigurationError(
			`Service requires a resilience adapter for: ${
				[...new Set(adapterPolicies.map((policy) => policy.type))].join(', ')
			}.`,
		);
	}
	for (const policy of adapterPolicies) {
		if (!runtime.supports(policy)) {
			throw new ServiceRuntimeConfigurationError(`The resilience adapter does not support ${policy.type}.`);
		}
	}
}
