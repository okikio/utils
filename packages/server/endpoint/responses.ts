/**
 * OpenAPI response objects for one endpoint operation: success bodies, pagination metadata and links, problem responses and their examples.
 *
 * @module
 */
import * as codec from '@okikio/schema/codec';
import { freeze as freezeOpenApi } from '../openapi.ts';
import type { ProblemDefinition } from '@okikio/http/problem';
import type { ResponseDefinition, ResponseExample } from '@okikio/http/response';
import { mediaType } from '@okikio/http/response';
import type { EndpointOperation } from './types.ts';
import { type OpenApiOptions } from './document.ts';
import { asJsonObject, definitionValues, isRecord, uniqueStrings } from './values.ts';
import { projectBareSchema } from './projection.ts';
/**
 * Group success and public problem declarations under their HTTP status.
 * Multiple declarations at one status merge their media schemas. A raw operation
 * with no declarations receives an explicitly undocumented default response.
 *
 * @internal
 */
export async function responseObjects(
	operation: EndpointOperation,
	problems: readonly ProblemDefinition[],
	internal: boolean,
	options: OpenApiOptions,
): Promise<Readonly<Record<string, unknown>>> {
	const byStatus = new Map<string, Readonly<Record<string, unknown>>[]>();
	for (const definition of definitionValues<ResponseDefinition>(operation.responses)) {
		appendStatus(byStatus, String(definition.status), await successResponseObject(definition, internal, options));
	}
	for (const definition of problems) {
		if (definition.exposure === 'internal' && !internal) continue;
		appendStatus(byStatus, String(definition.status), await problemResponseObject(definition, internal, options));
	}
	if (byStatus.size === 0) {
		if (!operation.rawResponse) {
			throw new TypeError(`Public operation ${operation.id} declares no response or problem definitions.`);
		}
		byStatus.set('default', [freezeOpenApi({ description: 'Undocumented raw response.' })]);
	}

	const result: Record<string, unknown> = Object.create(null);
	for (const [status, candidates] of byStatus) {
		result[status] = candidates.length === 1 ? candidates[0] : mergeResponses(candidates);
	}
	return freezeOpenApi(result);
}
/**
 * Describe response headers and the schema of the emitted wire body.
 * Codec output describes the wire direction; empty and redirect modes omit bodies.
 *
 * @internal
 */
async function successResponseObject(
	definition: ResponseDefinition,
	internal: boolean,
	options: OpenApiOptions,
): Promise<Readonly<Record<string, unknown>>> {
	const contentType = mediaType(definition) ?? 'application/json';
	const result: Record<string, unknown> = {
		description: definition.description,
	};
	if (definition.headers && Object.keys(definition.headers).length > 0) {
		result.headers = Object.fromEntries(
			Object.entries(definition.headers).map(([name, value]) => [
				name,
				freezeOpenApi({ schema: { type: 'string' }, example: value }),
			]),
		);
	}
	if (definition.schema !== undefined && definition.mode !== 'empty' && definition.mode !== 'redirect') {
		const projected = definition.jsonSchema !== undefined
			? freezeOpenApi(definition.jsonSchema)
			: await projectBareSchema(
				codec.is(definition.schema) ? codec.output(definition.schema) : definition.schema,
				internal,
				options,
				'response',
			);
		result.content = {
			[contentType]: {
				schema: responseBodySchema(definition, projected),
				...responseExamplesObject(definition.examples),
			},
		};
	}
	if (definition.mode === 'redirect') {
		result.headers = {
			...(isRecord(result.headers) ? result.headers : {}),
			Location: { schema: { type: 'string', format: 'uri-reference' } },
		};
	}
	return freezeOpenApi(result);
}
/**
 * Wrap the projected item schema in the response's actual envelope shape.
 * Page mode describes an array plus pagination metadata. This builds JSON Schema
 * data; it does not validate or materialize a response.
 *
 * @internal
 */
function responseBodySchema(definition: ResponseDefinition, schema: unknown): unknown {
	if (definition.mode === 'page') {
		const pagination = definition.pagination;
		const includeLinks = pagination?.links === 'body' || pagination?.links === 'both';
		return freezeOpenApi({
			type: 'object',
			required: ['data', 'meta'],
			properties: {
				data: { type: 'array', items: schema },
				meta: {
					type: 'object',
					required: ['pagination'],
					properties: {
						pagination: paginationMetadataSchema(
							pagination?.totals === 'body' || pagination?.totals === 'both',
						),
					},
					additionalProperties: true,
				},
				...(includeLinks ? { links: paginationLinksSchema() } : {}),
			},
			additionalProperties: false,
		});
	}
	if (definition.envelope === 'data' || definition.timestamp) {
		return freezeOpenApi({
			type: 'object',
			required: ['data'],
			properties: {
				data: schema,
				meta: {
					type: 'object',
					...(definition.timestamp ? { properties: { timestamp: { type: 'string', format: 'date-time' } } } : {}),
					additionalProperties: true,
				},
			},
			additionalProperties: false,
		});
	}
	return schema;
}
/**
 * Describe emitted page coordinates and optional totals as JSON Schema data.
 *
 * @internal
 */
function paginationMetadataSchema(includeTotals: boolean): Readonly<Record<string, unknown>> {
	return freezeOpenApi({
		type: 'object',
		required: ['kind', 'limit', 'hasMore'],
		properties: {
			kind: { type: 'string', enum: ['cursor', 'offset'] },
			limit: { type: 'integer', minimum: 1 },
			hasMore: { type: 'boolean' },
			cursor: { type: 'string' },
			offset: { type: 'integer', minimum: 0 },
			page: { type: 'integer', minimum: 1 },
			perPage: { type: 'integer', minimum: 1 },
			...(includeTotals
				? {
					total: { type: 'integer', minimum: 0 },
					approximateTotal: { type: 'integer', minimum: 0 },
					totalPages: { type: 'integer', minimum: 0 },
				}
				: {}),
			expiresAt: { type: 'string', format: 'date-time' },
		},
		additionalProperties: false,
	});
}
/**
 * Describe optional navigation relations as URI-reference strings.
 *
 * @internal
 */
function paginationLinksSchema(): Readonly<Record<string, unknown>> {
	const link = { type: 'string', format: 'uri-reference' };
	return freezeOpenApi({
		type: 'object',
		properties: { self: link, first: link, previous: link, next: link, last: link },
		additionalProperties: false,
	});
}
/**
 * Describe fixed RFC problem fields and optional extension properties.
 * Internal problems are filtered by the caller before this projection.
 *
 * @internal
 */
async function problemResponseObject(
	definition: ProblemDefinition,
	internal: boolean,
	options: OpenApiOptions,
): Promise<Readonly<Record<string, unknown>>> {
	const extensionSchema = definition.extensions === undefined
		? undefined
		: await projectBareSchema(definition.extensions.schema, internal, options, 'response');
	const extensionObject = asJsonObject(extensionSchema);
	const properties = {
		type: { type: 'string', const: definition.type, format: 'uri-reference' },
		title: { type: 'string', const: definition.title },
		status: { type: 'integer', const: definition.status },
		detail: { type: 'string' },
		instance: { type: 'string', format: 'uri-reference' },
		...(isRecord(extensionObject?.properties) ? extensionObject.properties : {}),
	};
	return freezeOpenApi({
		description: definition.description,
		content: {
			'application/problem+json': {
				schema: {
					type: 'object',
					properties,
					required: ['type', 'title', 'status'],
					additionalProperties: extensionObject?.additionalProperties ?? true,
				},
				...problemExamplesObject(definition),
			},
		},
	});
}
/**
 * Merge declarations sharing a status into one OpenAPI response.
 * Shared media types use oneOf when several schemas remain; headers merge by
 * field name and later descriptions join earlier ones. Collisions do not reject.
 *
 * @internal
 */
function mergeResponses(
	responses: readonly Readonly<Record<string, unknown>>[],
): Readonly<Record<string, unknown>> {
	const descriptions = uniqueStrings(responses.map((response) => String(response.description ?? '')).filter(Boolean));
	const media = new Map<string, unknown[]>();
	const headers: Record<string, unknown> = Object.create(null);
	for (const response of responses) {
		if (isRecord(response.headers)) Object.assign(headers, response.headers);
		if (!isRecord(response.content)) continue;
		for (const [contentType, value] of Object.entries(response.content)) {
			if (!isRecord(value)) continue;
			const schemas = media.get(contentType) ?? [];
			if (value.schema !== undefined) schemas.push(value.schema);
			media.set(contentType, schemas);
		}
	}
	const content: Record<string, unknown> = Object.create(null);
	for (const [contentType, schemas] of media) {
		content[contentType] = {
			schema: schemas.length === 1 ? schemas[0] : { oneOf: schemas },
		};
	}
	return freezeOpenApi({
		description: descriptions.join(' / ') || 'Response.',
		...(Object.keys(headers).length > 0 ? { headers } : {}),
		...(Object.keys(content).length > 0 ? { content } : {}),
	});
}
/**
 * Collect another declaration under its status; responseObjects() merges them later.
 *
 * @internal
 */
function appendStatus(
	byStatus: Map<string, Readonly<Record<string, unknown>>[]>,
	status: string,
	value: Readonly<Record<string, unknown>>,
): void {
	const values = byStatus.get(status) ?? [];
	values.push(value);
	byStatus.set(status, values);
}
/**
 * Index authored successful-response examples by key for OpenAPI output.
 *
 * @internal
 */
function responseExamplesObject(examples: readonly ResponseExample[] | undefined): Readonly<Record<string, unknown>> {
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
 * Combine each authored example with its problem's standard fields.
 * Example values remain author-controlled and are frozen by the output boundary.
 *
 * @internal
 */
function problemExamplesObject(definition: ProblemDefinition): Readonly<Record<string, unknown>> {
	if (!definition.examples || definition.examples.length === 0) return Object.freeze({});
	return freezeOpenApi({
		examples: Object.fromEntries(definition.examples.map((example) => [example.key, {
			...(example.summary !== undefined ? { summary: example.summary } : {}),
			value: {
				type: definition.type,
				title: definition.title,
				status: definition.status,
				...example.value,
			},
		}])),
	});
}
