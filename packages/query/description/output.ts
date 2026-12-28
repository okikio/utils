/** Describe parsed query structure while retaining bounded expression depth and complete field resources. @module */
import type { QueryFields, QueryPolicy } from '../types.ts';
import { paginationDefinitions } from '../pagination/definition.ts';
import { requirements } from './adapter.ts';
import { fieldProjection, schemaResources } from './field.ts';

/**
 * Describe the parsed structural type independently of URL parameter spelling.
 *
 * The finite expression definitions retain the configured depth and immediate
 * child limits without duplicating every possible tree. Parser work budgets and
 * relations across values, such as page arithmetic and unique sort fields, still
 * belong to parse/create. Scalar outputs must be projectable or supplied by the
 * caller; JavaScript-only outputs cannot receive a guessed JSON representation.
 */
export function outputSchema<Fields extends QueryFields>(
	definition: QueryPolicy<Fields>,
	target: 'draft-2020-12' | 'draft-07' = 'draft-2020-12',
): Record<string, unknown> {
	const definitionsKey = target === 'draft-07' ? 'definitions' : '$defs';
	const reference = `#/${definitionsKey}/expression`;
	const definitions: Record<string, unknown> = Object.create(null);
	const descriptors = new Map<string, string>();
	const resources = new Map<string, string>();
	const leaves: unknown[] = [];
	for (const [name, operators] of Object.entries(definition.filters)) {
		const field = definition.fields[name]!;
		const takesValue = (operators ?? []).some((operator) => operator.value !== 'none');
		let scalar = takesValue ? fieldProjection(field, name, 'output', target) : undefined;
		if (scalar !== undefined) {
			// Every operator points to one complete field document. Hoisting only
			// documents with a root ID would still duplicate nested resource IDs.
			// Reuse an identical descriptor across fields, but never let a second
			// document silently change the meaning of an existing resource ID.
			const descriptor = JSON.stringify(scalar);
			const existing = descriptors.get(descriptor);
			const key = existing ?? `field_${name}`;
			if (existing === undefined) {
				for (const id of schemaResources(scalar).identifiers) {
					const owner = resources.get(id);
					if (owner !== undefined) {
						throw new TypeError(
							`Query field ${JSON.stringify(name)} reuses JSON Schema $id or anchor ${JSON.stringify(id)} ` +
								`already declared by field ${
									JSON.stringify(owner)
								}. Supply distinct resource identifiers or the same complete field document.`,
						);
					}
					resources.set(id, name);
				}
				definitions[key] = scalar;
				descriptors.set(descriptor, key);
			}
			const hasProjection = typeof scalar === 'object' && scalar !== null;
			const id = hasProjection ? (scalar as Record<string, unknown>).$id : undefined;
			scalar = { $ref: typeof id === 'string' ? id : `#/${definitionsKey}/${key}` };
		}
		for (const operator of operators ?? []) {
			let value: unknown;
			if (operator.value !== 'none') {
				value = operator.value === 'one' ? scalar : {
					type: 'array',
					items: scalar,
					minItems: operator.value === 'pair' ? 2 : 1,
					maxItems: operator.value === 'pair' ? 2 : definition.maximumValuesPerFilter,
				};
			}
			leaves.push({
				type: 'object',
				properties: {
					field: { const: name },
					operator: { const: operator.name },
					...(operator.value === 'none' ? {} : { value }),
				},
				required: ['field', 'operator', ...(operator.value === 'none' ? [] : ['value'])],
				additionalProperties: false,
			});
		}
	}
	definitions.condition = leaves.length === 0 ? false : { anyOf: leaves };
	for (let depth = definition.maximumDepth; depth >= 1; depth--) {
		const variants: unknown[] = [{ $ref: `#/${definitionsKey}/condition` }];
		if (depth < definition.maximumDepth) {
			const child = { $ref: `#/${definitionsKey}/expression${depth + 1}` };
			for (const kind of definition.expressions) {
				variants.push(
					kind === 'not'
						? {
							type: 'object',
							properties: { kind: { const: 'not' }, filter: child },
							required: ['kind', 'filter'],
							additionalProperties: false,
						}
						: {
							type: 'object',
							properties: {
								kind: { const: kind },
								filters: {
									type: 'array',
									items: child,
									minItems: 1,
									maxItems: Math.min(definition.maximumSiblings, definition.maximumFilters),
								},
							},
							required: ['kind', 'filters'],
							additionalProperties: false,
						},
				);
			}
		}
		definitions[depth === 1 ? 'expression' : `expression${depth}`] = { anyOf: variants };
	}
	const selectable = Object.keys(definition.fields).filter((name) => definition.fields[name]!.selectable);
	const fieldSelections: unknown[] = [
		{
			type: 'object',
			properties: {
				kind: { const: 'simple' },
				// Authored defaults can exceed a request's selection budget. Keep
				// that exact default, without widening every explicit selection.
				fields: {
					anyOf: [{ const: [...definition.defaultFields] }, selection(selectable, definition.maximumSelectedFields)],
				},
			},
			required: ['kind', 'fields'],
			additionalProperties: false,
		},
	];
	if (Object.keys(definition.fieldsets).length > 0) {
		fieldSelections.push({
			type: 'object',
			properties: {
				kind: { const: 'resource' },
				resources: {
					type: 'object',
					minProperties: 1,
					properties: Object.fromEntries(
						Object.entries(definition.fieldsets).map((
							[name, fieldset],
						) => [name, selection(fieldset.fields, definition.maximumSelectedFields)]),
					),
					additionalProperties: false,
				},
			},
			required: ['kind', 'resources'],
			additionalProperties: false,
		});
	}
	const modes = paginationDefinitions(definition.pagination);
	const pagination: unknown[] = [];
	if (modes.cursor !== undefined) {
		pagination.push({
			type: 'object',
			properties: {
				kind: { const: 'cursor' },
				limit: { type: 'integer', minimum: modes.cursor.minimumLimit, maximum: modes.cursor.maximumLimit },
				cursor: { type: 'string', minLength: 1 },
			},
			required: ['kind', 'limit'],
			additionalProperties: false,
		});
	}
	if (modes.offset !== undefined) {
		const common = {
			kind: { const: 'offset' },
			limit: { type: 'integer', minimum: modes.offset.minimumLimit, maximum: modes.offset.maximumLimit },
			offset: { type: 'integer', minimum: 0, maximum: modes.offset.maximumOffset },
		};
		pagination.push({
			type: 'object',
			properties: { ...common, source: { const: 'offset' } },
			required: ['kind', 'limit', 'offset', 'source'],
			additionalProperties: false,
		}, {
			type: 'object',
			properties: {
				...common,
				source: { const: 'page' },
				page: {
					type: 'integer',
					minimum: 1,
					maximum: Math.min(
						Number.MAX_SAFE_INTEGER,
						Math.floor(modes.offset.maximumOffset / modes.offset.minimumLimit) + 1,
					),
				},
			},
			required: ['kind', 'limit', 'offset', 'source', 'page'],
			additionalProperties: false,
		});
	}
	const sortable = [
		...new Set([
			...Object.keys(definition.fields).filter((name) => definition.fields[name]!.sortable),
			...definition.order.map((entry) => entry.field),
		]),
	];
	const stable = definition.order.find((entry) => entry.tiebreaker)?.field;
	return {
		type: 'object',
		description:
			'Parsed query structure. Query parse/create additionally enforce total work budgets, unique sort fields and pagination arithmetic.',
		properties: {
			filter: { $ref: reference },
			order: {
				type: 'array',
				maxItems: requirements(definition).maximumSorts,
				items: sortable.length === 0 ? false : {
					anyOf: sortable.map((field) => ({
						type: 'object',
						properties: {
							field: { const: field },
							direction: { enum: ['asc', 'desc'] },
							tiebreaker: { const: field === stable },
						},
						required: ['field', 'direction', 'tiebreaker'],
						additionalProperties: false,
					})),
				},
				...(stable === undefined ? {} : {
					contains: { type: 'object', properties: { field: { const: stable } }, required: ['field'] },
				}),
			},
			fields: { anyOf: fieldSelections },
			pagination: { anyOf: pagination },
		},
		required: ['order', 'fields', 'pagination'],
		additionalProperties: false,
		[definitionsKey]: definitions,
	};
}

/** Empty permission sets still have a valid empty-list representation; JSON Schema forbids an empty enum. */
function selection(names: readonly string[], maximum: number): Record<string, unknown> {
	return {
		type: 'array',
		items: names.length === 0 ? false : { enum: [...names] },
		uniqueItems: true,
		maxItems: Math.min(names.length, maximum),
	};
}
