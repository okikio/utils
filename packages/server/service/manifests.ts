import * as catalog from '@okikio/collection/catalog';
import * as env from '@okikio/env';
import type { EndpointMethod } from '../endpoint/mod.ts';
import * as resilience from '@okikio/capability/resilience';
import type { ResiliencePolicy } from '@okikio/capability/resilience';
import type { ProblemDefinition } from '@okikio/http/problem';
import type { ResponseDefinition } from '@okikio/http/response';
import * as requirement from '@okikio/capability/requirement';
import * as resource from '@okikio/capability/resource';
import type { ResourceDefinition } from '@okikio/capability/resource';
import { ServerProblems } from '../problems.ts';
import type {
	ServiceDefinition,
	ServiceExecutionPlan,
	ServiceManifest,
	ServiceOperationContract,
	ServiceRoute,
	ServiceRouteManifestEntry,
	ServiceValidationIssue,
} from './types.ts';
import { issue, middlewareDefinitions, uniqueByIdentity } from './bindings.ts';

/**
 * Check that each resource imports the exact environment field declared by the service.
 * This validates declaration coverage without reading environment values or acquiring a provider.
 *
 * @internal
 */
function validateEnvironment(
	definition: ServiceDefinition,
	resources: readonly ResourceDefinition[],
	issues: ServiceValidationIssue[],
): void {
	for (const selected of resources) {
		const requirement = selected.environment;
		if (requirement === undefined) continue;
		if (definition.environment === undefined) {
			issues.push(
				issue(
					'missing-environment',
					`Resource ${JSON.stringify(selected.id)} requires environment values, but service ${
						JSON.stringify(definition.id)
					} has no environment definition.`,
					selected,
				),
			);
			continue;
		}
		for (const field of requirement.fields) {
			const supplied = definition.environment.fields[field.key];
			if (supplied !== field.field) {
				issues.push(
					issue(
						'environment-conflict',
						`Resource ${JSON.stringify(selected.id)} requires canonical environment field ${
							JSON.stringify(field.key)
						} that is not imported by service ${JSON.stringify(definition.id)}.`,
						selected,
					),
				);
			}
		}
	}
}

/**
 * Include framework problem envelopes reachable through declared input, response, resource, and resilience behavior.
 * Documentation then describes failures the runtime can emit even when the endpoint did not author them.
 *
 * @internal
 */
function generatedServerProblems(
	route: ServiceRoute,
	policies: readonly import('@okikio/capability/resilience').ResiliencePolicy[],
	hasResources: boolean,
): readonly ProblemDefinition[] {
	const definitions: ProblemDefinition[] = [
		ServerProblems.UndeclaredResult,
		ServerProblems.Internal,
	];
	if (hasResources) definitions.unshift(ServerProblems.RuntimeUnavailable);
	const hasInput = Object.keys(route.endpoint.inputs).length > 0 ||
		Object.keys(route.operation.inputs).length > 0;
	if (hasInput) definitions.unshift(ServerProblems.InvalidRequest);
	const hasBodyInput = route.endpoint.inputs.json !== undefined || route.endpoint.inputs.form !== undefined ||
		route.operation.inputs.json !== undefined || route.operation.inputs.form !== undefined;
	if (hasBodyInput) definitions.unshift(ServerProblems.UnsupportedMediaType);
	if (
		catalog.values<ResponseDefinition>(route.operation.responses ?? []).some((definition) =>
			definition.mode !== 'empty' && definition.mode !== 'redirect'
		)
	) {
		definitions.unshift(ServerProblems.NotAcceptable);
	}
	if (policies.some((policy) => policy.type === 'idempotency')) definitions.unshift(ServerProblems.IdempotencyConflict);
	if (policies.some((policy) => policy.type === 'rate-limit')) definitions.unshift(ServerProblems.RateLimited);
	if (policies.some((policy) => policy.type === 'bulkhead' || policy.type === 'circuit-breaker')) {
		definitions.unshift(ServerProblems.CapacityUnavailable);
	}
	if (policies.some((policy) => policy.type === 'body-limit')) definitions.unshift(ServerProblems.BodyTooLarge);
	if (policies.some((policy) => policy.type === 'timeout')) definitions.unshift(ServerProblems.DeadlineExceeded);
	return definitions;
}

/**
 * Classify HTTP method replay expectations for resilience validation; this does not prove handler idempotency.
 *
 * @internal
 */
function operationSafety(method: EndpointMethod): import('@okikio/capability/resilience').ResilienceOperationSafety {
	if (method === 'get' || method === 'head' || method === 'options') return 'safe';
	if (method === 'put' || method === 'delete') return 'idempotent';
	return 'unsafe';
}

/**
 * Precompute request parsing and resilience work for one effective operation.
 *
 * The plan removes repeated policy scans from the request path. It does not
 * remove declared validation, authentication, requirements, or middleware.
 *
 * @internal
 */
function executionPlan(
	route: ServiceRoute,
	policies: readonly ResiliencePolicy[],
): ServiceExecutionPlan {
	const inputs = [] as ServiceExecutionPlan['inputs'][number][];
	for (const source of ['param', 'query', 'header', 'cookie', 'json', 'form', 'raw'] as const) {
		const slot = route.operation.inputs[source] ?? route.endpoint.inputs[source];
		if (slot !== undefined) inputs.push(Object.freeze({ source, slot }));
	}

	let bodyLimit: number | undefined;
	let timeout: Temporal.Duration | undefined;
	const admission: ResiliencePolicy[] = [];
	const operation: ResiliencePolicy[] = [];
	for (const policy of policies) {
		if (policy.type === 'body-limit') {
			bodyLimit = policy.bytes;
			continue;
		}
		if (policy.type === 'timeout') {
			timeout = policy.duration;
			continue;
		}
		if (resilience.stage(policy) === 'admission') admission.push(policy);
		else operation.push(policy);
	}

	return Object.freeze(
		{
			inputs: Object.freeze(inputs),
			...(bodyLimit === undefined ? {} : { bodyLimit }),
			...(timeout === undefined ? {} : { timeout }),
			admission: Object.freeze(admission),
			operation: Object.freeze(operation),
		} satisfies ServiceExecutionPlan,
	);
}

/**
 * Erase parameter spelling when detecting route conflicts so /people/:id and /people/:name collide.
 *
 * @internal
 */
function normalizeRouteShape(path: string): string {
	return path.replace(/:[^/]+/g, ':parameter').replace(/\/+/g, '/');
}

/**
 * Project the resolved graph into stable diagnostic data, including reachable resources and requirements.
 * IDs describe the graph; runtime lookup still uses exact definition objects.
 *
 * @internal
 */
function manifest(
	definition: ServiceDefinition,
	operations: readonly ServiceOperationContract[],
	implementations?: import('@okikio/capability/resource').ResourceImplementationSet,
): ServiceManifest {
	const resources = uniqueByIdentity(operations.flatMap((operation) => operation.resources));
	const effects = uniqueByIdentity(operations.flatMap((operation) => operation.effects));
	return Object.freeze({
		id: definition.id,
		path: definition.path,
		...(definition.description !== undefined ? { description: definition.description } : {}),
		routes: Object.freeze(operations.map(routeManifest)),
		...(definition.environment !== undefined ? { environment: env.manifest(definition.environment) } : {}),
		resources: Object.freeze(resources.map((entry) => entry.id)),
		resourceGraph: resource.document(resources, implementations),
		requirements: requirement.document(requirement.compose(operations.map((operation) => operation.requirements))),
		reachableRequirements: requirement.document(
			requirement.compose(operations.map((operation) => operation.reachableRequirements)),
		),
		effects: Object.freeze(effects.map((entry) => entry.id)),
		problems: Object.freeze(
			uniqueByIdentity(operations.flatMap((operation) => operation.problems)).map((entry) => entry.id),
		),
		responses: Object.freeze(
			uniqueByIdentity(operations.flatMap((operation) => operation.responses)).map((entry) => entry.id),
		),
		middleware: Object.freeze(
			uniqueByIdentity(operations.flatMap((operation) => middlewareDefinitions(operation.middleware))).map((entry) =>
				entry.id
			),
		),
		resiliency: Object.freeze([
			...new Set(operations.flatMap((operation) => operation.resiliency.map((policy) => policy.type))),
		]),
		workflows: Object.freeze(definition.workflows.map((workflow) => workflow.id)),
		observers: Object.freeze(definition.observers.map((observer) => observer.id)),
	});
}

/**
 * Describe one effective method/path with its inherited contracts and precomputed input/policy stages.
 *
 * @internal
 */
function routeManifest(operation: ServiceOperationContract): ServiceRouteManifestEntry {
	return Object.freeze({
		id: operation.id,
		method: operation.method.toUpperCase() as Uppercase<EndpointMethod>,
		path: operation.path,
		operationId: operation.operation.operationId,
		endpointId: operation.endpoint.id,
		authentication: Object.freeze(operation.authentication.map(definitionId)),
		requirements: requirement.document(operation.requirements),
		reachableRequirements: requirement.document(operation.reachableRequirements),
		effects: Object.freeze(operation.effects.map((entry) => entry.id)),
		resources: Object.freeze(operation.resources.map((entry) => entry.id)),
		problems: Object.freeze(operation.problems.map((entry) => entry.id)),
		responses: Object.freeze(operation.responses.map((entry) => entry.id)),
		middleware: Object.freeze({
			wholeRequest: Object.freeze(operation.middleware.wholeRequest.map((entry) => entry.id)),
			beforeValidation: Object.freeze(operation.middleware.beforeValidation.map((entry) => entry.id)),
			afterValidation: Object.freeze(operation.middleware.afterValidation.map((entry) => entry.id)),
			aroundOperation: Object.freeze(operation.middleware.aroundOperation.map((entry) => entry.id)),
		}),
		resiliency: resilience.document(operation.resiliency),
		execution: Object.freeze({
			inputs: Object.freeze(operation.execution.inputs.map((input) => input.source)),
			...(operation.execution.bodyLimit === undefined ? {} : { bodyLimit: operation.execution.bodyLimit }),
			...(operation.execution.timeout === undefined ? {} : { timeout: operation.execution.timeout.toString() }),
		}),
	});
}

/**
 * Use an authored diagnostic ID when available; anonymous positions are display labels, not authority.
 *
 * @internal
 */
function definitionId(value: unknown, index: number): string {
	const hasId = typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string';
	return hasId ? (value as { id: string }).id : `anonymous:${index}`;
}
export { executionPlan, generatedServerProblems, manifest, normalizeRouteShape, operationSafety, validateEnvironment };
