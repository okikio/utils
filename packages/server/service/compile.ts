import { routes as serviceRoutes } from './route.ts';
import * as catalog from '@okikio/collection/catalog';
import type { CatalogEntryIdentity } from '@okikio/collection/catalog';
import * as endpoint from '@okikio/server/endpoint';
import * as effect from '@okikio/capability/effect';
import type { EffectDefinition } from '@okikio/capability/effect';
import type { EmptyEndpointHost, EndpointDefinition, EndpointOperation } from '@okikio/server/endpoint';
import * as middleware from '@okikio/server/middleware';
import type { MiddlewareDefinition, MiddlewareInput } from '@okikio/server/middleware';
import * as resilience from '@okikio/capability/resilience';
import type { ResilienceInput } from '@okikio/capability/resilience';
import type { ProblemDefinition } from '@okikio/http/problem';
import * as requirement from '@okikio/capability/requirement';
import type { RequirementDefinition } from '@okikio/capability/requirement';
import * as resource from '@okikio/capability/resource';
import type { ResourceDefinition } from '@okikio/capability/resource';
import { prepareRoutes } from '../http/mod.ts';
import { leafEndpoints } from './definition.ts';
import type {
	CompiledService,
	CompiledServiceDefinition,
	EffectiveServiceOperation,
	ServiceDefinition,
	ServiceImplementation,
	ServiceManifest,
	ServiceOperationContract,
	ServiceRoute,
	ServiceValidationIssue,
	ServiceValidationResult,
} from './types.ts';
import {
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
} from './bindings.ts';
import {
	executionPlan,
	generatedServerProblems,
	manifest,
	normalizeRouteShape,
	operationSafety,
	validateEnvironment,
} from './manifests.ts';

/** Error raised when service compilation finds one or more contract defects. */
export class ServiceCompilationError extends Error {
	/** Structured validation issues retained for inspection without matching error messages. */
	readonly issues: readonly ServiceValidationIssue[];

	/** Retain service validation issues when compilation cannot produce a valid route set. */
	constructor(issues: readonly ServiceValidationIssue[]) {
		super(
			`Service compilation failed with ${issues.length} issue${issues.length === 1 ? '' : 's'}:\n${
				issues.map((issue) => `- ${issue.message}`).join('\n')
			}`,
		);
		this.name = 'ServiceCompilationError';
		this.issues = Object.freeze([...issues]);
	}
}

/** Validate an import-safe service definition without requiring runtime implementations. */
export function validate(definition: ServiceDefinition): ServiceValidationResult {
	const issues: ServiceValidationIssue[] = [];
	const endpointValidation = endpoint.validate(definition.endpoints);
	if (!endpointValidation.valid) {
		for (const item of endpointValidation.issues) issues.push(issue('invalid-endpoint', item.message, item.definition));
	}
	const routes = collectRoutes(definition);
	validatePolicies(definition, issues);
	validateRouteIdentity(routes, issues);
	return issues.length === 0
		? Object.freeze({ valid: true, routes: Object.freeze(routes) })
		: Object.freeze({ valid: false, issues: Object.freeze(issues) });
}

/** Return exact endpoints whose effective service contract requires authentication. */
export function authenticated(definition: ServiceDefinition): readonly EndpointDefinition[] {
	const validation = validate(definition);
	if (!validation.valid) throw new ServiceCompilationError(validation.issues);
	const policyTargets = new Map(
		definition.policies.map((policy) => [policy, new Set(leafEndpoints(policy.endpoints))] as const),
	);
	const result = new Set<EndpointDefinition>();
	for (const route of validation.routes) {
		const sources = contributionSources(definition, route, policyTargets);
		if (sources.some((source) => definitionValues(source.authentication).length > 0)) {
			result.add(route.endpoint);
		}
	}
	return Object.freeze([...result]);
}

/** Compile a definition and its exact runtime implementation into one authoritative service artifact. */
export function compile<
	Definition extends ServiceDefinition,
	Host extends object = EmptyEndpointHost,
>(implementation: ServiceImplementation<Definition, Host>): CompiledService<Definition, Host> {
	try {
		return compileImplementation(implementation);
	} catch (error) {
		if (error instanceof ServiceCompilationError) throw error;
		throw new ServiceCompilationError(Object.freeze([
			issue(
				'invalid-definition',
				error instanceof Error
					? `Service ${JSON.stringify(implementation.definition.id)} could not be compiled: ${error.message}`
					: `Service ${JSON.stringify(implementation.definition.id)} could not be compiled.`,
			),
		]));
	}
}

/**
 * Resolve inherited operation contracts from definitions alone.
 *
 * Validates routes, policies, middleware ordering, resource dependencies,
 * environment declarations, and resiliency without requiring runtime bindings.
 * No environment values are read and no resources are acquired.
 */
export function compileDefinition<Definition extends ServiceDefinition>(
	definition: Definition,
): CompiledServiceDefinition<Definition> {
	try {
		return resolveDefinition(definition);
	} catch (error) {
		if (error instanceof ServiceCompilationError) throw error;
		throw new ServiceCompilationError(Object.freeze([
			issue(
				'invalid-definition',
				`Service ${JSON.stringify(definition.id)} could not be compiled: ${
					error instanceof Error ? error.message : String(error)
				}`,
			),
		]));
	}
}

/** Resolve static contributions once for documentation and runtime binding. @internal */
function resolveDefinition<Definition extends ServiceDefinition>(
	definition: Definition,
): CompiledServiceDefinition<Definition> {
	// Phase 1: validate and flatten the static route graph before considering
	// runtime implementations. This preserves authoring provenance for later
	// diagnostics and generated artifacts.
	const validation = validate(definition);
	const issues: ServiceValidationIssue[] = validation.valid ? [] : [...validation.issues];
	const routes = validation.valid ? validation.routes : collectRoutes(definition);

	const policyTargets = new Map(
		definition.policies.map((policy) => [policy, new Set(leafEndpoints(policy.endpoints))] as const),
	);
	const effective: ServiceOperationContract[] = [];
	const usedResources = new Set<ResourceDefinition>();

	// Phase 3: resolve the effective contract for each concrete method/path.
	// Contributions are additive from service -> targeted policies -> groups ->
	// endpoint -> operation; inner layers cannot silently erase outer contributions.
	for (const route of routes) {
		const sources = contributionSources(definition, route, policyTargets);
		const middlewareInput: readonly MiddlewareInput[] = sources.flatMap(
			(source) => source.middleware === undefined ? [] : [source.middleware],
		);
		const middlewareValidation = middleware.validate(middlewareInput);
		if (!middlewareValidation.valid) {
			for (const item of middlewareValidation.issues) {
				issues.push(issue('invalid-definition', item.message, item.definition));
			}
			continue;
		}

		const resourceRoots = concreteResourceDefinitions([
			...definitions<CatalogEntryIdentity>(sources, 'resources'),
			...middlewareDefinitions(middlewareValidation.plan).flatMap((candidate) =>
				candidate.resources === undefined ? [] : catalog.values(candidate.resources)
			),
		], issues);
		const resources = collectResourceClosure(resourceRoots);
		for (const resourceDefinition of resources) usedResources.add(resourceDefinition);

		const resiliencyInput = [
			...sources.flatMap((source) => source.resiliency === undefined ? [] : [source.resiliency]),
			...middlewareDefinitions(middlewareValidation.plan).flatMap((candidate) =>
				candidate.resiliency === undefined ? [] : [candidate.resiliency]
			),
		] as readonly ResilienceInput[];
		const resiliencyValidation = resilience.validate(
			resiliencyInput,
			{ safety: operationSafety(route.method) },
		);
		if (!resiliencyValidation.valid) {
			for (const item of resiliencyValidation.issues) {
				issues.push(issue('invalid-resiliency', `${route.id}: ${item.message}`, item.policy));
			}
			continue;
		}

		const effects = effect.compose(
			definitions<EffectDefinition>(sources, 'effects'),
			middlewareDefinitions(middlewareValidation.plan).flatMap((candidate) =>
				candidate.effects === undefined ? [] : effect.compose(candidate.effects)
			),
		);

		const problems = uniqueByIdentity([
			...definitions<ProblemDefinition>(sources, 'problems'),
			...middlewareDefinitions(middlewareValidation.plan).flatMap((candidate) =>
				candidate.problems === undefined ? [] : catalog.values(candidate.problems)
			),
			...generatedServerProblems(route, resiliencyValidation.policies, resources.length > 0),
		]);
		const responses = route.operation.responses === undefined
			? Object.freeze([])
			: catalog.values(route.operation.responses);
		const execution = executionPlan(route, resiliencyValidation.policies);

		effective.push(Object.freeze({
			...route,
			middleware: middlewareValidation.plan,
			authentication: Object.freeze(sources.flatMap((source) => definitionValues(source.authentication))),
			requirements: requirement.compose(
				definitions<RequirementDefinition>(sources, 'requirements'),
				middlewareDefinitions(middlewareValidation.plan).flatMap((candidate) =>
					candidate.requirements === undefined ? [] : requirement.compose(candidate.requirements)
				),
			),
			reachableRequirements: requirement.compose(
				definitions<RequirementDefinition>(sources, 'requirements'),
				middlewareDefinitions(middlewareValidation.plan).flatMap((candidate) =>
					candidate.requirements === undefined ? [] : requirement.compose(candidate.requirements)
				),
				resource.reachable(resources),
			),
			effects,
			resources: Object.freeze(resources),
			problems: Object.freeze(problems),
			responses: Object.freeze(responses),
			resiliency: resiliencyValidation.policies,
			execution,
		}));
	}

	validateEnvironment(definition, [...usedResources], issues);
	// Phase 4: fail atomically. A partially linked service is never returned.
	if (issues.length > 0) throw new ServiceCompilationError(Object.freeze(issues));
	const operations = Object.freeze(effective);
	return Object.freeze({
		kind: 'compiled-service-definition',
		definition,
		operations,
		manifest: manifest(definition, operations),
	});
}

/** Bind exact runtime implementations to an admitted static contract. @internal */
function compileImplementation<
	Definition extends ServiceDefinition,
	Host extends object = EmptyEndpointHost,
>(implementation: ServiceImplementation<Definition, Host>): CompiledService<Definition, Host> {
	const definition = implementation.definition;
	const contract = compileDefinition(definition);
	const routes = contract.operations;
	const issues: ServiceValidationIssue[] = [];
	const handlerByEndpoint = indexEndpointHandlers(implementation.endpoints, routes, issues);
	const middlewareByDefinition = indexMiddlewareHandlers(implementation.middleware, issues);
	const resourceByDefinition = indexResourceImplementations(implementation.resources.implementations, issues);
	const effective: EffectiveServiceOperation[] = [];
	const usedMiddleware = new Set<MiddlewareDefinition>();
	const usedResources = new Set<ResourceDefinition>();
	for (const operation of routes) {
		const handler = handlerByEndpoint.get(operation.endpoint)?.get(operation.operation);
		if (handler === undefined) {
			issues.push(
				issue(
					'missing-endpoint-handler',
					`Operation ${JSON.stringify(operation.operation.id)} has no endpoint handler.`,
					operation.operation,
				),
			);
		} else {
			effective.push(Object.freeze({ ...operation, handler }));
		}
		for (const candidate of middlewareDefinitions(operation.middleware)) {
			usedMiddleware.add(candidate);
			if (!middlewareByDefinition.has(candidate)) {
				issues.push(
					issue(
						'missing-middleware-handler',
						`Middleware ${JSON.stringify(candidate.id)} has no runtime handler.`,
						candidate,
					),
				);
			}
		}
		for (const candidate of operation.resources) {
			usedResources.add(candidate);
			if (!resourceByDefinition.has(candidate)) {
				issues.push(
					issue(
						'missing-resource-implementation',
						`Resource ${JSON.stringify(candidate.id)} has no runtime implementation.`,
						candidate,
					),
				);
			}
		}
	}
	for (const binding of implementation.endpoints) {
		if (!routes.some((route) => route.endpoint === binding.endpoint && route.operation === binding.operation)) {
			issues.push(
				issue(
					'extraneous-endpoint-handler',
					`Endpoint handler for ${JSON.stringify(binding.operation.id)} is outside service ${
						JSON.stringify(definition.id)
					}.`,
					binding,
				),
			);
		}
	}
	for (const handler of implementation.middleware) {
		if (!usedMiddleware.has(handler.definition)) {
			issues.push(
				issue(
					'extraneous-middleware-handler',
					`Middleware handler ${JSON.stringify(handler.definition.id)} is not referenced by service ${
						JSON.stringify(definition.id)
					}.`,
					handler,
				),
			);
		}
	}
	for (const resourceImplementation of implementation.resources.implementations) {
		if (!usedResources.has(resourceImplementation.definition)) {
			issues.push(
				issue(
					'resource-conflict',
					`Resource implementation ${
						JSON.stringify(resourceImplementation.definition.id)
					} is not reachable from service ${JSON.stringify(definition.id)}.`,
					resourceImplementation,
				),
			);
		}
	}

	if (issues.length > 0) throw new ServiceCompilationError(Object.freeze(issues));
	const operations = Object.freeze(effective);
	return Object.freeze({
		kind: 'compiled-service',
		routePlan: prepareRoutes(
			operations.map((operation) =>
				Object.freeze({ kind: 'route' as const, method: operation.method, path: operation.path })
			),
		),
		definition,
		implementation,
		operations,
		manifest: manifest(definition, operations, implementation.resources),
	});
}

/** Return the deterministic manifest retained by a compiled service. */
export function document(compiled: CompiledService | CompiledServiceDefinition): ServiceManifest {
	return compiled.manifest;
}

/**
 * Copy the shared flattened service route graph so validation can retain its own ordered list.
 *
 * @internal
 */
function collectRoutes(definition: ServiceDefinition): ServiceRoute[] {
	return [...serviceRoutes(definition)];
}

/**
 * Reject policy targets outside the service by endpoint object identity; equal IDs do not import authority.
 *
 * @internal
 */
function validatePolicies(definition: ServiceDefinition, issues: ServiceValidationIssue[]): void {
	const available = new Set(leafEndpoints(definition.endpoints));
	for (const policy of definition.policies) {
		for (const target of leafEndpoints(policy.endpoints)) {
			if (!available.has(target)) {
				issues.push(
					issue(
						'policy-target-outside-service',
						`Policy ${JSON.stringify(policy.id)} targets endpoint ${JSON.stringify(target.id)} outside service ${
							JSON.stringify(definition.id)
						}.`,
						policy,
					),
				);
			}
		}
	}
}

/**
 * Reject conflicting method/path shapes and operation IDs before any router is constructed.
 * Parameter names do not distinguish otherwise identical route shapes.
 *
 * @internal
 */
function validateRouteIdentity(routes: readonly ServiceRoute[], issues: ServiceValidationIssue[]): void {
	const routeOwners = new Map<string, ServiceRoute>();
	const operationOwners = new Map<string, EndpointOperation>();
	for (const route of routes) {
		const key = `${route.method} ${normalizeRouteShape(route.path)}`;
		const existing = routeOwners.get(key);
		if (existing && existing.operation !== route.operation) {
			issues.push(
				issue('route-conflict', `${route.method.toUpperCase()} ${route.path} conflicts with ${existing.path}.`, route),
			);
		}
		routeOwners.set(key, route);
		const operationOwner = operationOwners.get(route.operation.operationId);
		if (operationOwner && operationOwner !== route.operation) {
			issues.push(
				issue(
					'operation-id-conflict',
					`Operation ID ${JSON.stringify(route.operation.operationId)} is duplicated.`,
					route.operation,
				),
			);
		}
		operationOwners.set(route.operation.operationId, route.operation);
	}
}
