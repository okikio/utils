/** Document HTTP parameter vocabulary while refusing an unfaithful executable input projection. @module */
import type { QueryFields, QueryPolicy } from '../types.ts';
import { paginationDefinitions } from '../pagination/definition.ts';
import { wireOperator } from '../url/operators.ts';
import { fieldProjection, schemaResources } from './field.ts';

/**
 * Describe the HTTP parameter vocabulary for documentation tools.
 *
 * Encoded operands are decoded before field validation, and repeated keys and
 * nested input containers have separate parser rules. This document explains
 * those forms and their budgets; compiling it cannot replace Query parsing.
 *
 * @internal
 */
export function wireSchema<Fields extends QueryFields>(
	definition: QueryPolicy<Fields>,
	target: 'draft-2020-12' | 'draft-07' = 'draft-2020-12',
): Readonly<Record<string, unknown>> {
	const properties: Record<string, unknown> = Object.create(null);
	const patternProperties: Record<string, unknown> = Object.create(null);
	const tagged = Object.freeze({ type: 'string', pattern: '^~json:' });
	const wrappers = definition.expressions.map((kind) =>
		kind === 'not' ? '\\[\\$not\\]' : `\\[\\$${kind}\\]\\[(?:0|[1-9]\\d*)\\]`
	).join('|');
	const grouped = definition.maximumDepth < 2 ? undefined : `^filter(?:${wrappers}){1,${definition.maximumDepth - 1}}`;
	/** Describe the flat spelling and the enabled grouped spellings for the same filter operand. */
	function parameter(name: string, value: unknown): void {
		properties[`filter${name}`] = value;
		if (grouped !== undefined) patternProperties[`${grouped}${escapePattern(name)}$`] = value;
	}
	for (const [fieldName, operators] of Object.entries(definition.filters)) {
		const fieldDefinition = definition.fields[fieldName]!;
		const takesSingleValue = (operators ?? []).some((operator) => operator.value === 'one');
		const fieldSchema = takesSingleValue ? fieldProjection(fieldDefinition, fieldName, 'input', target) : {};
		if (schemaResources(fieldSchema).linked) {
			// OpenAPI copies each parameter schema into its own location. A local
			// definition or repeated resource ID cannot retain its scope there.
			throw new TypeError(
				`Query field ${JSON.stringify(fieldName)} uses JSON Schema resource identifiers or references. ` +
					'Provide inline jsonSchema metadata for wireSchema() so each HTTP parameter can be documented independently.',
			);
		}
		const typedFieldSchema = Object.freeze({ anyOf: Object.freeze([fieldSchema, tagged]) });
		const implicit = (operators ?? []).filter((operator) =>
			operator.name === 'eq' || operator.name === 'isNull' || operator.name === 'isNotNull'
		);
		if (implicit.length > 0) {
			const acceptsValue = implicit.some((operator) => operator.name === 'eq');
			const keywords: string[] = [];
			if (implicit.some((operator) => operator.name === 'isNull')) keywords.push('null');
			if (implicit.some((operator) => operator.name === 'isNotNull')) keywords.push('not_null');
			let schema: Readonly<Record<string, unknown>>;
			if (acceptsValue && keywords.length > 0) {
				schema = Object.freeze({
					anyOf: Object.freeze([fieldSchema, tagged, Object.freeze({ type: 'string', enum: Object.freeze(keywords) })]),
				});
			} else if (acceptsValue) schema = typedFieldSchema;
			else schema = Object.freeze({ type: 'string', enum: Object.freeze(keywords) });
			parameter(
				`[${fieldName}]`,
				Object.freeze({
					...schema,
					description: `Filter ${fieldName} by equality${keywords.length > 0 ? ` or ${keywords.join('/')}` : ''}.`,
				}),
			);
		}
		for (const operator of operators ?? []) {
			let description = operator.description;
			if (operator.value === 'pair') {
				description = `${operator.description} Supply two comma-separated values or a typed list.`;
			} else if (operator.value === 'many') {
				description =
					`${operator.description} Supply a comma-separated or typed list. Repeated parameters remain separate conditions.`;
			}
			parameter(
				`[${fieldName}][${wireOperator(operator.name)}]`,
				Object.freeze({
					...(operator.value === 'one' ? typedFieldSchema : { type: 'string' }),
					description,
				}),
			);
		}
	}
	if (Object.values(definition.fields).some((field) => field.sortable)) {
		properties.sort = Object.freeze({
			type: 'string',
			description:
				'Comma-separated field:asc or field:desc entries. A unique stable tiebreaker is appended when omitted.',
			examples: [definition.order.map((entry) => `${entry.field}:${entry.direction}`).join(',')],
		});
	}
	if (Object.values(definition.fields).some((field) => field.selectable)) {
		properties.fields = Object.freeze({
			type: 'string',
			description: 'Comma-separated selected fields for the primary resource.',
			examples: [definition.defaultFields.join(',')],
		});
	}
	for (const [resource, fieldset] of Object.entries(definition.fieldsets)) {
		properties[`fields[${resource}]`] = Object.freeze({
			type: 'string',
			description: fieldset.description ?? `Comma-separated fields for ${resource}.`,
			examples: [fieldset.fields.join(',')],
		});
	}
	const modes = paginationDefinitions(definition.pagination);
	if (modes.cursor !== undefined) {
		properties[modes.cursor.parameters.cursor] = Object.freeze({
			type: 'string',
			minLength: 1,
			description: 'Opaque cursor returned by a previous response.',
		});
		properties[modes.cursor.parameters.limit] = integerParameter(
			modes.cursor.minimumLimit,
			modes.cursor.maximumLimit,
			'Maximum number of records returned.',
		);
	}
	if (modes.offset !== undefined) {
		properties[modes.offset.parameters.offset] = Object.freeze({
			type: 'integer',
			minimum: 0,
			maximum: modes.offset.maximumOffset,
			description: 'Number of records to skip. Do not combine with page/per_page.',
		});
		properties[modes.offset.parameters.limit] ??= integerParameter(
			modes.offset.minimumLimit,
			modes.offset.maximumLimit,
			'Maximum number of records returned with offset pagination.',
		);
		properties[modes.offset.parameters.page] = Object.freeze({
			type: 'integer',
			minimum: 1,
			description: 'One-indexed page number. Do not combine with cursor or offset.',
		});
		properties[modes.offset.parameters.perPage] = integerParameter(
			modes.offset.minimumLimit,
			modes.offset.maximumLimit,
			'Number of records per page.',
		);
	}
	return Object.freeze({
		type: 'object',
		description: 'HTTP parameter documentation. Validate decoded operands and request budgets with the query parser.',
		additionalProperties: true,
		properties: Object.freeze(properties),
		patternProperties: Object.freeze(patternProperties),
		'x-query': Object.freeze({
			expressions: definition.expressions,
			maximumDepth: definition.maximumDepth,
			maximumSiblings: definition.maximumSiblings,
			maximumFilters: definition.maximumFilters,
			maximumValuesPerFilter: definition.maximumValuesPerFilter,
			maximumValueLength: definition.maximumValueLength,
			maximumParameters: definition.maximumParameters,
			valueCodec: '~json:',
		}),
	});
}

/**
 * Refuse an executable input projection that would erase decoding constraints.
 * A tagged payload can contain malformed JSON or a value rejected by its field
 * validator. Advertising a prefix pattern as equivalent input validation would
 * permit both. Keeping this failure at conversion leaves normal parsing usable.
 */
export function inputSchema<Fields extends QueryFields>(definition: QueryPolicy<Fields>): never {
	const field = Object.entries(definition.filters).find(([, operators]) =>
		(operators ?? []).some((operator) => operator.value !== 'none')
	)?.[0];
	const representation = field === undefined
		? 'URL parameter containers and decoded pagination values'
		: `~json: encoded operands for field ${JSON.stringify(field)}`;
	throw new TypeError(
		`Query input accepts ${representation}, which cannot be represented faithfully as JSON Schema. ` +
			'Use wireSchema() for HTTP documentation and parse() or create() for validation.',
	);
}

/**
 * Creates the integer query-parameter contract used by pagination and other numeric query fields.
 *
 * @internal
 */
export function integerParameter(
	minimum: number,
	maximum: number,
	description: string,
): Readonly<Record<string, unknown>> {
	return Object.freeze({ type: 'integer', minimum, maximum, description });
}

/** Escape public field/operator text when documenting bracket expression paths. */
function escapePattern(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
