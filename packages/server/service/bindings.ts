import * as catalog from '@okikio/collection/catalog';
import type { CatalogEntryIdentity } from '@okikio/collection/catalog';
import type {
	AnyEndpointHandlerBinding,
	EndpointContributions,
	EndpointDefinition,
	EndpointOperation,
} from '@okikio/server/endpoint';
import type { MiddlewareDefinition, MiddlewareHandler } from '@okikio/server/middleware';
import type { ResourceDefinition, ResourceImplementationAny } from '@okikio/capability/resource';
import type {
	ServiceContributions,
	ServiceDefinition,
	ServicePolicy,
	ServiceRoute,
	ServiceValidationIssue,
	ServiceValidationSubject,
} from './types.ts';

/**
 * Order additive contributions from service, targeted policies, groups, endpoint, then operation.
 * Returning all scopes prevents an inner declaration from silently removing outer requirements.
 *
 * @internal
 */
function contributionSources(
	service: ServiceDefinition,
	route: ServiceRoute,
	policyTargets: ReadonlyMap<ServicePolicy, ReadonlySet<EndpointDefinition>>,
): readonly (ServiceContributions | EndpointContributions)[] {
	return Object.freeze([
		service,
		...service.policies.filter((policy) => policyTargets.get(policy)?.has(route.endpoint)),
		...route.groups,
		route.endpoint,
		route.operation,
	]);
}

/**
 * Expand one contribution field through the shared catalog, preserving exact definition objects and source order.
 *
 * @internal
 */
function definitions<Entry extends CatalogEntryIdentity>(
	sources: readonly (ServiceContributions | EndpointContributions)[],
	field: 'requirements' | 'effects' | 'resources' | 'problems',
): Entry[] {
	const result: Entry[] = [];
	for (const source of sources) {
		const input = source[field] as import('@okikio/collection/catalog').DefinitionInput<Entry> | undefined;
		if (input !== undefined) result.push(...catalog.values(input));
	}
	return result;
}

/**
 * Flatten middleware stage lists for dependency/implementation coverage checks; runtime stages remain separate.
 *
 * @internal
 */
function middlewareDefinitions(plan: import('@okikio/server/middleware').MiddlewarePlan): MiddlewareDefinition[] {
	return [
		...plan.wholeRequest,
		...plan.beforeValidation,
		...plan.afterValidation,
		...plan.aroundOperation,
	];
}

/**
 * Index handlers by exact endpoint and operation objects, recording duplicate runtime bindings.
 * Outside-service bindings are omitted here and reported by the later coverage pass.
 *
 * @internal
 */
function indexEndpointHandlers(
	bindings: readonly AnyEndpointHandlerBinding[],
	routes: readonly ServiceRoute[],
	issues: ServiceValidationIssue[],
): ReadonlyMap<EndpointDefinition, ReadonlyMap<EndpointOperation, AnyEndpointHandlerBinding>> {
	const result = new Map<EndpointDefinition, Map<EndpointOperation, AnyEndpointHandlerBinding>>();
	const servicePairs = new Map<EndpointDefinition, ReadonlySet<EndpointOperation>>();
	for (const route of routes) {
		const current = servicePairs.get(route.endpoint);
		if (current?.has(route.operation)) continue;
		servicePairs.set(route.endpoint, new Set([...(current ?? []), route.operation]));
	}

	for (const binding of bindings) {
		const serviceOperations = servicePairs.get(binding.endpoint);
		if (!serviceOperations?.has(binding.operation)) continue;
		let endpointBindings = result.get(binding.endpoint);
		if (!endpointBindings) {
			endpointBindings = new Map();
			result.set(binding.endpoint, endpointBindings);
		}
		const existing = endpointBindings.get(binding.operation);
		if (existing && existing !== binding) {
			issues.push(issue(
				'invalid-definition',
				`Operation ${JSON.stringify(binding.operation.id)} has duplicate handlers for endpoint ${
					JSON.stringify(binding.endpoint.id)
				}.`,
				binding,
			));
		}
		endpointBindings.set(binding.operation, binding);
	}
	return result;
}

/**
 * Index one handler per exact middleware definition and accumulate duplicate-binding issues.
 *
 * @internal
 */
function indexMiddlewareHandlers(
	handlers: readonly MiddlewareHandler[],
	issues: ServiceValidationIssue[],
): ReadonlyMap<MiddlewareDefinition, MiddlewareHandler> {
	const result = new Map<MiddlewareDefinition, MiddlewareHandler>();
	for (const handler of handlers) {
		const existing = result.get(handler.definition);
		if (existing && existing !== handler) {
			issues.push(
				issue(
					'invalid-definition',
					`Middleware ${JSON.stringify(handler.definition.id)} has duplicate handlers.`,
					handler,
				),
			);
		}
		result.set(handler.definition, handler);
	}
	return result;
}

/**
 * Require one definition object per resource ID and one runtime implementation per exact definition.
 *
 * @internal
 */
function indexResourceImplementations(
	implementations: readonly ResourceImplementationAny[],
	issues: ServiceValidationIssue[],
): ReadonlyMap<ResourceDefinition, ResourceImplementationAny> {
	const result = new Map<ResourceDefinition, ResourceImplementationAny>();
	const ids = new Map<string, ResourceDefinition>();
	for (const implementation of implementations) {
		const owner = ids.get(implementation.definition.id);
		if (owner && owner !== implementation.definition) {
			issues.push(
				issue(
					'resource-conflict',
					`Resource ID ${JSON.stringify(implementation.definition.id)} belongs to different definitions.`,
					implementation,
				),
			);
		}
		ids.set(implementation.definition.id, implementation.definition);
		const existing = result.get(implementation.definition);
		if (existing && existing !== implementation) {
			issues.push(
				issue(
					'resource-conflict',
					`Resource ${JSON.stringify(implementation.definition.id)} has duplicate implementations.`,
					implementation,
				),
			);
		}
		result.set(implementation.definition, implementation);
	}
	return result;
}

/**
 * Reject generic catalog references that do not carry a concrete Resource dependency declaration.
 *
 * @internal
 */
function concreteResourceDefinitions(
	candidates: readonly CatalogEntryIdentity[],
	issues: ServiceValidationIssue[],
): ResourceDefinition[] {
	const result: ResourceDefinition[] = [];
	for (const definition of candidates) {
		if (!isConcreteResource(definition)) {
			issues.push(issue(
				'invalid-definition',
				`Resource reference ${JSON.stringify(definition.id)} is not a concrete @okikio/resource definition.`,
				definition,
			));
			continue;
		}
		result.push(definition);
	}
	return result;
}

/**
 * Admit the concrete resource shape needed for dependency traversal; string identity alone is insufficient.
 *
 * @internal
 */
function isConcreteResource(value: CatalogEntryIdentity): value is ResourceDefinition {
	return value.kind === 'resource' &&
		typeof value === 'object' && value !== null &&
		'dependencies' in value &&
		typeof (value as { readonly dependencies?: unknown }).dependencies === 'object' &&
		(value as { readonly dependencies?: unknown }).dependencies !== null;
}

/**
 * Traverse dependencies before dependants while rejecting active-path cycles and conflicting resource IDs.
 * Shared dependencies are retained once, in deterministic acquisition order.
 *
 * @internal
 */
function collectResourceClosure(roots: readonly ResourceDefinition[]): ResourceDefinition[] {
	const result: ResourceDefinition[] = [];
	const visited = new Set<ResourceDefinition>();
	const visiting: ResourceDefinition[] = [];
	const ids = new Map<string, ResourceDefinition>();
	const visit = (definition: ResourceDefinition): void => {
		const owner = ids.get(definition.id);
		if (owner && owner !== definition) {
			throw new TypeError(`Resource ID ${JSON.stringify(definition.id)} belongs to different definitions.`);
		}
		ids.set(definition.id, definition);
		const cycle = visiting.indexOf(definition);
		if (cycle >= 0) {
			throw new TypeError(
				`Resource dependency cycle: ${[...visiting.slice(cycle), definition].map((item) => item.id).join(' -> ')}`,
			);
		}
		if (visited.has(definition)) return;
		visiting.push(definition);
		for (const dependency of Object.values(definition.dependencies)) visit(dependency);
		visiting.pop();
		visited.add(definition);
		result.push(definition);
	};
	for (const root of roots) visit(root);
	return result;
}

/**
 * Deduplicate repeated definition objects while rejecting distinct objects that claim the same ID.
 *
 * @internal
 */
function uniqueByIdentity<Entry extends CatalogEntryIdentity>(input: readonly Entry[]): Entry[] {
	const result: Entry[] = [];
	const seen = new Set<Entry>();
	const ids = new Map<string, Entry>();
	for (const entry of input) {
		const owner = ids.get(entry.id);
		if (owner && owner !== entry) {
			throw new TypeError(`Definition ID ${JSON.stringify(entry.id)} belongs to different objects.`);
		}
		ids.set(entry.id, entry);
		if (!seen.has(entry)) {
			seen.add(entry);
			result.push(entry);
		}
	}
	return result;
}

/**
 * Read optional authored catalog input as exact definitions; absence contributes an empty immutable list.
 *
 * @internal
 */
function definitionValues<Entry extends import('@okikio/collection/catalog').CatalogEntryIdentity>(
	input: import('@okikio/collection/catalog').DefinitionInput<Entry> | undefined,
): readonly Entry[] {
	return input === undefined ? Object.freeze([]) : catalog.values(input);
}

/**
 * Create one immutable service-validation issue discovered during compilation.
 *
 * @internal
 */
function issue(
	code: ServiceValidationIssue['code'],
	message: string,
	definition?: ServiceValidationSubject,
): ServiceValidationIssue {
	return definition === undefined ? Object.freeze({ code, message }) : Object.freeze({ code, message, definition });
}
export {
	collectResourceClosure,
	concreteResourceDefinitions,
	contributionSources,
	definitions,
	definitionValues,
	indexEndpointHandlers,
	indexMiddlewareHandlers,
	indexResourceImplementations,
	issue,
	middlewareDefinitions,
	uniqueByIdentity,
};
