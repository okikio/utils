import { pathParameters } from './path.ts';

import * as record from '@okikio/collection/record';

import { freeze as freezeOpenApi } from '../openapi.ts';

import type { ProblemDefinition } from '@okikio/http/problem';

import { validate } from './definition.ts';
import type {
	EndpointCompositionInput,
	EndpointDefinition,
	EndpointExample,
	EndpointGroup,
	EndpointInputSlot,
	EndpointInputSource,
	EndpointOperation,
} from './types.ts';
import {
	type EndpointVisit,
	type NormalizedOpenApiOptions,
	type OpenApiDocument,
	type OpenApiOptions,
	type OpenApiServer,
} from './document.ts';
import {
	asJsonObject,
	definitionValues,
	documented,
	isInternal,
	isRecord,
	isString,
	uniqueDefinitions,
	uniqueStrings,
} from './values.ts';
import { projectSchema, walk } from './projection.ts';
import { responseObjects } from './responses.ts';
export type {
	OpenApiComponents,
	OpenApiDocument,
	OpenApiOptions,
	OpenApiSchemaProjectionContext,
	OpenApiSchemaProjector,
	OpenApiSecurityRequirement,
	OpenApiSecurityScheme,
	OpenApiServer,
	OpenApiSpecVersion,
} from './document.ts';

/**
 * Generate an endpoint-only OpenAPI document from the exact imported graph.
 *
 * Service-level authentication schemes, servers, and compiler-generated
 * failures are added after effective-operation resolution by `service.openapi`.
 */
export async function openapi(
	input: EndpointCompositionInput,
	options: OpenApiOptions,
): Promise<OpenApiDocument> {
	const normalizedOptions = normalizeOptions(options);
	const validation = validate(input);
	if (!validation.valid) {
		throw new TypeError(
			`Cannot project invalid endpoint definitions:\n${
				validation.issues.map((issue) => `- ${issue.message}`).join('\n')
			}`,
		);
	}

	const paths: Record<string, Record<string, unknown>> = Object.create(null);
	for (const visit of walk(input)) {
		const path = openApiPath(visit.path);
		const pathItem = paths[path] ??= Object.create(null) as Record<string, unknown>;
		for (const operation of visit.endpoint.operations) {
			const internal = isInternal(visit.groups, visit.endpoint, operation);
			if (internal && !normalizedOptions.includeInternal) continue;
			if (pathItem[operation.method] !== undefined) {
				throw new TypeError(
					`OpenAPI path ${operation.method.toUpperCase()} ${path} is declared more than once.`,
				);
			}
			pathItem[operation.method] = await operationObject(visit, operation, internal, normalizedOptions);
		}
	}

	return freezeOpenApi({
		openapi: normalizedOptions.specVersion,
		info: {
			title: normalizedOptions.title,
			version: normalizedOptions.version,
			...(normalizedOptions.description !== undefined ? { description: normalizedOptions.description } : {}),
		},
		paths,
		...(normalizedOptions.servers !== undefined
			? { servers: Object.freeze(normalizedOptions.servers.map((server) => freezeOpenApi({ ...server }))) }
			: {}),
	});
}

/**
 * Project one operation's effective input slots and declared output descriptions.
 * Operation input overrides endpoint input. Tags combine group, endpoint and
 * operation metadata; runtime middleware is not invoked.
 *
 * @internal
 */
async function operationObject(
	visit: EndpointVisit,
	operation: EndpointOperation,
	internal: boolean,
	options: OpenApiOptions,
): Promise<Readonly<Record<string, unknown>>> {
	const parameters: unknown[] = [];
	let requestBody: unknown;
	for (
		const source of [
			'param',
			'query',
			'header',
			'cookie',
			'json',
			'form',
			'raw',
		] as const satisfies readonly EndpointInputSource[]
	) {
		const slot = operation.inputs[source] ?? visit.endpoint.inputs[source];
		if (!slot) continue;
		const schema = await projectSchema(slot, internal, options);
		if (source === 'json' || source === 'form' || source === 'raw') {
			requestBody = requestBodyObject(source, slot, schema);
			continue;
		}
		parameters.push(...parameterObjects(source, slot, schema, visit.path));
	}

	const responses = await responseObjects(
		operation,
		problemDefinitions(visit.groups, visit.endpoint, operation),
		internal,
		options,
	);
	const tags = uniqueStrings([
		...visit.groups.flatMap((group) => group.tags ?? []),
		...(visit.endpoint.tags ?? []),
		...(operation.tags ?? []),
	]);

	return freezeOpenApi({
		operationId: operation.operationId,
		...(operation.summary !== undefined ? { summary: operation.summary } : {}),
		...(operation.description !== undefined ? { description: operation.description } : {}),
		...(tags.length > 0 ? { tags } : {}),
		...(operation.deprecated === true ? { deprecated: true } : {}),
		...(parameters.length > 0 ? { parameters } : {}),
		...(requestBody !== undefined ? { requestBody } : {}),
		responses,
	});
}

/**
 * Describe flat wire fields as OpenAPI parameters.
 * Path properties must match the template exactly. Repeated query arrays use
 * form/explode syntax; nested query objects reject because no parser is declared.
 *
 * @internal
 */
function parameterObjects(
	source: 'param' | 'query' | 'header' | 'cookie',
	slot: EndpointInputSlot,
	schema: unknown,
	path: string,
): readonly Readonly<Record<string, unknown>>[] {
	const object = asJsonObject(schema);
	const documentedInput = documented(slot);
	if (!object || !isRecord(object.properties)) {
		if (source === 'param') {
			throw new TypeError(`Path schema for ${path} must project an object with one property per route parameter.`);
		}
		return [freezeOpenApi({
			in: source,
			name: source,
			required: documentedInput?.required ?? false,
			schema,
			...(documentedInput?.description !== undefined ? { description: documentedInput.description } : {}),
			...examplesObject(documentedInput?.examples),
		})];
	}

	const properties = object.properties;
	const required = new Set(Array.isArray(object.required) ? object.required.filter(isString) : []);
	const pathNames = source === 'param' ? pathParameters(path) : [];
	if (source === 'param') {
		const projectedNames = Object.keys(properties);
		const missing = pathNames.filter((name) => !projectedNames.includes(name));
		const extra = projectedNames.filter((name) => !pathNames.includes(name));
		if (missing.length > 0 || extra.length > 0) {
			throw new TypeError(
				`Path parameter schema for ${path} does not match the route template ` +
					`(missing: ${missing.join(', ') || 'none'}; extra: ${extra.join(', ') || 'none'}).`,
			);
		}
	}

	return Object.freeze(
		Object.entries(properties).map(([name, property]) => {
			const nestedObject = asJsonObject(property)?.type === 'object';
			const nestedArray = asJsonObject(property)?.type === 'array';
			if (source === 'query' && nestedObject) {
				throw new TypeError(
					`Nested query parameter ${JSON.stringify(name)} has no declared wire serialization. ` +
						'Use a flat query schema or add an explicit transport parser before documenting deep-object syntax.',
				);
			}
			const describeParameter = documentedInput?.description !== undefined && Object.keys(properties).length === 1;
			const explodeArray = source === 'query' && nestedArray;
			return freezeOpenApi({
				in: source === 'param' ? 'path' : source,
				name,
				required: source === 'param' || required.has(name),
				schema: property,
				...(describeParameter ? { description: documentedInput.description } : {}),
				...(explodeArray ? { style: 'form', explode: true } : {}),
			});
		}),
	);
}

/**
 * Describe the selected body mode and its authored media type.
 * Required defaults to true; this declaration does not parse a request body.
 *
 * @internal
 */
function requestBodyObject(
	source: 'json' | 'form' | 'raw',
	slot: EndpointInputSlot,
	schema: unknown,
): Readonly<Record<string, unknown>> {
	const input = documented(slot);
	const mediaType = input?.contentType ?? requestMedia(source);
	return freezeOpenApi({
		required: input?.required ?? true,
		...(input?.description !== undefined ? { description: input.description } : {}),
		content: {
			[mediaType]: {
				schema,
				...examplesObject(input?.examples),
			},
		},
	});
}

/**
 * Collect group, endpoint and operation problems, retaining unique imported identities.
 *
 * @internal
 */
function problemDefinitions(
	groups: readonly EndpointGroup[],
	endpoint: EndpointDefinition,
	operation: EndpointOperation,
): readonly ProblemDefinition[] {
	return uniqueDefinitions([
		...groups.flatMap((group) => definitionValues<ProblemDefinition>(group.problems)),
		...definitionValues<ProblemDefinition>(endpoint.problems),
		...definitionValues<ProblemDefinition>(operation.problems),
	]);
}

/**
 * Index authored input examples by key for OpenAPI output.
 *
 * @internal
 */
function examplesObject(examples: readonly EndpointExample[] | undefined): Readonly<Record<string, unknown>> {
	if (!examples || examples.length === 0) return Object.freeze({});
	return freezeOpenApi({
		examples: Object.fromEntries(examples.map((example) => [example.key, {
			...(example.summary !== undefined ? { summary: example.summary } : {}),
			...(example.description !== undefined ? { description: example.description } : {}),
			value: example.value,
		}])),
	});
}

/**
 * Choose the default documented media type for JSON, form or raw body input.
 *
 * @internal
 */
function requestMedia(source: 'json' | 'form' | 'raw'): string {
	if (source === 'json') return 'application/json';
	if (source === 'form') return 'application/x-www-form-urlencoded';
	return 'application/octet-stream';
}

/** Normalize OpenAPI options before projection can observe caller mutation or accessors. @internal */
function normalizeOptions(options: OpenApiOptions): NormalizedOpenApiOptions {
	record.assert(options, 'OpenAPI options');
	if (typeof options.title !== 'string' || options.title.length === 0) {
		throw new TypeError('OpenAPI title must be a non-empty string.');
	}
	if (typeof options.version !== 'string' || options.version.length === 0) {
		throw new TypeError('OpenAPI version must be a non-empty string.');
	}
	if (options.description !== undefined && typeof options.description !== 'string') {
		throw new TypeError('OpenAPI description must be a string.');
	}
	if (options.includeInternal !== undefined && typeof options.includeInternal !== 'boolean') {
		throw new TypeError('includeInternal must be a boolean.');
	}
	if (options.schemaProjector !== undefined && typeof options.schemaProjector !== 'function') {
		throw new TypeError('schemaProjector must be a function.');
	}
	const specVersion = options.specVersion ?? '3.1.2';
	if (!['3.1.0', '3.1.1', '3.1.2', '3.2.0'].includes(specVersion)) {
		throw new TypeError('Unsupported OpenAPI specVersion.');
	}
	if (
		options.schemaProjectorMode !== undefined && options.schemaProjectorMode !== 'fallback' &&
		options.schemaProjectorMode !== 'override'
	) throw new TypeError('schemaProjectorMode must be fallback or override.');
	const servers = options.servers === undefined ? undefined : normalizeServers(options.servers);
	return Object.freeze(
		{
			title: options.title,
			version: options.version,
			specVersion,
			...(options.description !== undefined ? { description: options.description } : {}),
			...(options.includeInternal !== undefined ? { includeInternal: options.includeInternal } : {}),
			...(servers !== undefined ? { servers } : {}),
			...(options.schemaProjector !== undefined ? { schemaProjector: options.schemaProjector } : {}),
			...(options.schemaProjectorMode !== undefined ? { schemaProjectorMode: options.schemaProjectorMode } : {}),
		} satisfies NormalizedOpenApiOptions,
	);
}

/** Snapshot advertised servers as inert OpenAPI data. @internal */
function normalizeServers(servers: readonly OpenApiServer[]): readonly OpenApiServer[] {
	if (!Array.isArray(servers)) throw new TypeError('OpenAPI servers must be an array.');
	const result: OpenApiServer[] = [];
	for (const server of servers) {
		record.assert(server, 'OpenAPI server');
		if (typeof server.url !== 'string' || server.url.length === 0) {
			throw new TypeError('OpenAPI server URL must be a non-empty string.');
		}
		if (server.description !== undefined && typeof server.description !== 'string') {
			throw new TypeError('OpenAPI server description must be a string.');
		}
		result.push(
			Object.freeze({
				url: server.url,
				...(server.description !== undefined ? { description: server.description } : {}),
			}),
		);
	}
	return Object.freeze(result);
}

/**
 * Replace :name route tokens with OpenAPI {name} parameter notation.
 *
 * @internal
 */
function openApiPath(path: string): string {
	return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}
