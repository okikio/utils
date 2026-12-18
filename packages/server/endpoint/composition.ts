import type { StandardSchemaV1 } from '@standard-schema/spec';
import * as recordCore from '@okikio/collection/record';
import { normalizePathTemplate, pathParameters } from './path.ts';
import type {
	EndpointCompositionInput,
	EndpointDefinition,
	EndpointDocument,
	EndpointEntry,
	EndpointGroup,
	EndpointGroupInput,
	EndpointGroupMembers,
	EndpointGroupSelection,
	EndpointMethod,
	EndpointOperation,
	EndpointOperationDocument,
	EndpointSchema,
	EndpointValidationIssue,
	EndpointValidationResult,
} from './types.ts';
import {
	assertId,
	assertPath,
	contributionIds,
	flattenComposition,
	freezeNamedEntries,
	inputSources,
	isNamedMembers,
	issue,
	pickContributions,
	pickDocumentation,
	validateBody,
	walkComposition,
} from './construction.ts';

/** Define a static endpoint group with shared prefix and contributions. */
export function group<
	const Path extends string,
	const Members extends EndpointGroupMembers,
>(
	definition: EndpointGroupInput<Path, Members>,
): EndpointGroup<Path, Members extends Readonly<Record<string, EndpointEntry>> ? Members : undefined> {
	recordCore.assert(definition, 'endpoint group definition');
	assertId(definition.id, 'endpoint group');
	assertPath(definition.path);
	const named = isNamedMembers(definition.endpoints) ? freezeNamedEntries(definition.endpoints) : undefined;
	const endpoints = named ? Object.values(named) : flattenComposition(definition.endpoints as EndpointCompositionInput);
	if (endpoints.length === 0) throw new TypeError('An endpoint group must contain at least one endpoint or group.');
	return Object.freeze({
		...pickContributions(definition),
		...pickDocumentation(definition),
		kind: 'endpoint-group',
		id: definition.id,
		description: definition.description,
		path: definition.path,
		endpoints: Object.freeze(endpoints),
		...(named ? { entries: named } : {}),
	}) as EndpointGroup<Path, Members extends Readonly<Record<string, EndpointEntry>> ? Members : undefined>;
}

/** Select named members from an endpoint group without copying definitions. */
export function select<
	Group extends EndpointGroup<string, Entries>,
	const Entries extends Readonly<Record<string, EndpointEntry>>,
	const Keys extends readonly (keyof Entries & string)[],
>(source: Group, keys: Keys): EndpointGroupSelection<Group, Pick<Entries, Keys[number]>> {
	if (!source.entries) throw new TypeError(`Endpoint group ${JSON.stringify(source.id)} has no named entry record.`);
	const selected: EndpointEntry[] = [];
	const uniqueKeys: string[] = [];
	const seen = new Set<string>();
	for (const key of keys) {
		if (seen.has(key)) continue;
		seen.add(key);
		if (!Object.hasOwn(source.entries, key)) {
			throw new TypeError(`Endpoint group ${JSON.stringify(source.id)} does not contain key ${JSON.stringify(key)}.`);
		}
		uniqueKeys.push(key);
		selected.push(source.entries[key]!);
	}
	return Object.freeze({
		kind: 'endpoint-group-selection',
		id: `${source.id}:selection:${uniqueKeys.join(',')}`,
		description: `Selection from endpoint group ${source.id}.`,
		source,
		keys: Object.freeze(uniqueKeys),
		endpoints: Object.freeze(selected),
	}) as EndpointGroupSelection<Group, Pick<Entries, Keys[number]>>;
}

/** Compose endpoint paths, groups, selections, and nested arrays. */
export function compose(...inputs: readonly EndpointCompositionInput[]): readonly EndpointEntry[] {
	const flattened = flattenComposition(inputs);
	const result: EndpointEntry[] = [];
	const seen = new Set<EndpointEntry>();
	const ids = new Map<string, EndpointEntry>();
	for (const entry of flattened) {
		const owner = ids.get(entry.id);
		if (owner && owner !== entry) throw new TypeError(`Endpoint identifier ${JSON.stringify(entry.id)} is duplicated.`);
		ids.set(entry.id, entry);
		if (seen.has(entry)) continue;
		seen.add(entry);
		result.push(entry);
	}
	return Object.freeze(result);
}

/** Validate a complete endpoint composition without acquiring runtime values. */
export function validate(input: EndpointCompositionInput): EndpointValidationResult {
	const issues: EndpointValidationIssue[] = [];
	const endpoints: EndpointDefinition[] = [];
	const endpointIds = new Map<string, EndpointEntry>();
	const operationIds = new Map<string, EndpointOperation>();
	const operationEndpoints = new Map<EndpointOperation, EndpointDefinition>();
	const routeOwners = new Map<string, EndpointDefinition>();

	walkComposition(input, '', [], (endpoint, fullPath, groups) => {
		endpoints.push(endpoint);
		const endpointOwner = endpointIds.get(endpoint.id);
		if (endpointOwner && endpointOwner !== endpoint) {
			issues.push(issue('duplicate-id', `Endpoint ID ${JSON.stringify(endpoint.id)} is duplicated.`, endpoint));
		}
		endpointIds.set(endpoint.id, endpoint);
		if (endpoint.operations.length === 0) {
			issues.push(issue('missing-operation', `Endpoint ${endpoint.id} has no operations.`, endpoint));
		}
		if (pathParameters(fullPath).length > 0 && endpoint.inputs.param === undefined) {
			issues.push(
				issue('missing-path-schema', `Endpoint ${endpoint.id} has route parameters but no param schema.`, endpoint),
			);
		}
		const seenMethods = new Set<EndpointMethod>();
		for (const operation of endpoint.operations) {
			if (seenMethods.has(operation.method)) {
				issues.push(
					issue('duplicate-method', `${endpoint.id} defines ${operation.method.toUpperCase()} twice.`, operation),
				);
			}
			seenMethods.add(operation.method);
			const operationOwner = operationIds.get(operation.id);
			if (operationOwner && operationOwner !== operation) {
				issues.push(
					issue('duplicate-operation-id', `Operation ID ${JSON.stringify(operation.id)} is duplicated.`, operation),
				);
			}
			operationIds.set(operation.id, operation);
			const owningEndpoint = operationEndpoints.get(operation);
			if (owningEndpoint && owningEndpoint !== endpoint) {
				issues.push(issue(
					'duplicate-operation-id',
					`Operation ${JSON.stringify(operation.id)} is attached to both ${JSON.stringify(owningEndpoint.id)} and ${
						JSON.stringify(endpoint.id)
					}. Each imported operation must have one endpoint path owner.`,
					operation,
				));
			}
			operationEndpoints.set(operation, endpoint);
			const declaredResponses = contributionIds(operation.responses);
			const declaredProblems = [
				...groups.flatMap((group) => contributionIds(group.problems)),
				...contributionIds(endpoint.problems),
				...contributionIds(operation.problems),
			];
			if (!operation.rawResponse && declaredResponses.length === 0 && declaredProblems.length === 0) {
				issues.push(issue(
					'missing-result',
					`Operation ${operation.id} declares neither a response nor a problem result.`,
					operation,
				));
			}
			validateBody(operation, issues);
			const routeKey = `${operation.method} ${normalizePathTemplate(fullPath)}`;
			const routeOwner = routeOwners.get(routeKey);
			if (routeOwner && routeOwner !== endpoint) {
				issues.push(
					issue('ambiguous-route', `${routeKey} is owned by both ${routeOwner.id} and ${endpoint.id}.`, endpoint),
				);
			}
			routeOwners.set(routeKey, endpoint);
		}
	});

	return issues.length === 0
		? Object.freeze({ valid: true, endpoints: Object.freeze(endpoints) })
		: Object.freeze({ valid: false, issues: Object.freeze(issues) });
}

/** Create deterministic JSON-safe endpoint documentation. */
export function document(input: EndpointCompositionInput): readonly EndpointDocument[] {
	const documents: EndpointDocument[] = [];
	walkComposition(input, '', [], (endpoint, fullPath, groups) => {
		documents.push(Object.freeze({
			id: endpoint.id,
			path: fullPath,
			groupIds: Object.freeze(groups.map((item) => item.id)),
			operations: Object.freeze(endpoint.operations.map((operation): EndpointOperationDocument =>
				Object.freeze({
					id: operation.id,
					method: operation.method,
					operationId: operation.operationId,
					...(operation.summary !== undefined ? { summary: operation.summary } : {}),
					...(operation.description !== undefined ? { description: operation.description } : {}),
					tags: operation.tags ?? Object.freeze([]),
					deprecated: operation.deprecated ?? false,
					internal: operation.internal ?? false,
					inputs: Object.freeze(inputSources.filter((source) =>
						operation.inputs[source] !== undefined || endpoint.inputs[source] !== undefined
					)),
					responses: contributionIds(operation.responses),
					problems: Object.freeze([...contributionIds(endpoint.problems), ...contributionIds(operation.problems)]),
					resources: Object.freeze([...contributionIds(endpoint.resources), ...contributionIds(operation.resources)]),
					effects: Object.freeze([
						...groups.flatMap((group) =>
							contributionIds(group.effects)
						),
						...contributionIds(endpoint.effects),
						...contributionIds(operation.effects),
					]),
				})
			)),
		}));
	});
	return Object.freeze(documents);
}

/** Validate a value against any Standard Schema-compatible contract. */
export async function match<Schema extends EndpointSchema>(
	schema: Schema,
	value: unknown,
): Promise<
	| Readonly<{ readonly success: true; readonly value: StandardSchemaV1.InferOutput<Schema> }>
	| Readonly<{ readonly success: false; readonly issues: readonly StandardSchemaV1.Issue[] }>
> {
	const result = await schema['~standard'].validate(value);
	return result.issues
		? Object.freeze({ success: false, issues: Object.freeze([...result.issues]) })
		: Object.freeze({ success: true, value: result.value as StandardSchemaV1.InferOutput<Schema> });
}
