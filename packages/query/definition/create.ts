/** Construct the shared query policy while each public entrypoint owns its field requirements. @module */
import { freezeFields, freezeFieldsets, freezeFilters, validateSelectedFields } from '../fields.ts';
import { validateOrder } from '../sort.ts';
import { document, inputSchema, outputSchema, requirements, validateAdapter, wireSchema } from '../description/mod.ts';
import { assertPositiveInteger, QueryValidationError } from '../validation.ts';
import { safeParse } from '../parse.ts';
import { encode, stringify } from '../url/encode.ts';
import { inspect, normalize } from '../normalize.ts';
import { safeCreate } from '../authoring.ts';
import type { QueryDefinition, QueryDefinitionInput } from '../definition.ts';
import type {
	QueryAdapterCapabilities,
	QueryAllowedOperator,
	QueryCondition,
	QueryFieldInput,
	QueryFields,
	QueryFilters,
	QueryOperandArguments,
	QueryValue,
} from '../types.ts';

/** Entry-point policy; empty parent fields are valid only when a selection declares child collections. */
interface DefinitionOptions {
	/** Allow an empty parent field map after the selection has validated its child collections. */
	readonly allowEmptyFields?: boolean;
}

/** Snapshot declarations and construct the policy shared by complete queries and standalone selections. */
export function create<
	const Fields extends QueryFields,
	const Filters extends QueryFilters<Fields> = QueryFilters<Fields> & Readonly<Record<string, never>>,
>(
	input: QueryDefinitionInput<Fields, Filters>,
	options: DefinitionOptions = {},
): QueryDefinition<Fields, Filters> {
	const fields = freezeFields(input.fields);
	if (!options.allowEmptyFields && Object.keys(fields).length === 0) {
		throw new TypeError('A query definition must expose at least one field.');
	}
	const filters = freezeFilters((input.filters ?? {}) as QueryFilters<Fields>, fields);
	const defaultOrder = Object.freeze([...(input.order ?? [])]);
	validateOrder(defaultOrder, fields, input.pagination);
	const defaultFields = Object.freeze(
		input.defaultFields ? [...input.defaultFields] : Object.keys(fields).filter((key) => fields[key]!.selectable),
	) as readonly (keyof Fields & string)[];
	validateSelectedFields(defaultFields, fields);
	const fieldsets = freezeFieldsets(input.fieldsets ?? {});
	const maximumFilters = input.maximumFilters ?? 20;
	const maximumSorts = input.maximumSorts ?? 5;
	const maximumSelectedFields = input.maximumSelectedFields ?? 100;
	const maximumValuesPerFilter = input.maximumValuesPerFilter ?? 100;
	const maximumValueLength = input.maximumValueLength ?? 4_096;
	const maximumValueDepth = input.maximumValueDepth ?? 8;
	const maximumValueNodes = input.maximumValueNodes ?? 1024;
	const maximumValueBytes = input.maximumValueBytes ?? 65_536;
	const maximumParameters = input.maximumParameters ?? 200;
	const maximumDepth = input.maximumDepth ?? 8;
	const maximumSiblings = input.maximumSiblings ?? 100;
	const expressions = Object.freeze([...new Set(input.expressions ?? ['all'] as const)]);
	if (!expressions.includes('all') || expressions.some((kind) => kind !== 'all' && kind !== 'any' && kind !== 'not')) {
		throw new TypeError('Query expressions must include all and may only include all, any, and not.');
	}
	for (
		const [name, value] of Object.entries({
			maximumFilters,
			maximumSorts,
			maximumSelectedFields,
			maximumValuesPerFilter,
			maximumValueLength,
			maximumValueDepth,
			maximumValueNodes,
			maximumValueBytes,
			maximumParameters,
			maximumDepth,
			maximumSiblings,
		})
	) assertPositiveInteger(value, name);

	const definition: QueryDefinition<Fields, Filters> = {
		kind: 'query-definition',
		fields,
		filters: filters as Filters,
		expressions,
		order: defaultOrder,
		pagination: input.pagination,
		fieldsets,
		maximumFilters,
		maximumSorts,
		maximumSelectedFields,
		maximumValuesPerFilter,
		maximumValueLength,
		maximumValueDepth,
		maximumValueNodes,
		maximumValueBytes,
		maximumParameters,
		maximumDepth,
		maximumSiblings,
		defaultFields,
		...(input.description !== undefined ? { description: input.description } : {}),
		'~standard': {
			version: 1,
			vendor: 'utils-query',
			jsonSchema: {
				input: (options) => {
					assertTarget(options.target);
					return inputSchema(definition);
				},
				output: (options) => {
					assertTarget(options.target);
					return outputSchema(definition, options.target);
				},
			},
			validate: async (value: unknown) => {
				const result = await safeParse(definition, value);
				return result.success ? { value: result.value } : { issues: result.issues };
			},
		},
		wireSchema: () => wireSchema(definition),
		parse: async (value: unknown) => {
			const result = await safeParse(definition, value);
			if (result.success) return result.value;
			throw new QueryValidationError(result.issues);
		},
		safeParse: (value: unknown) => safeParse(definition, value),
		condition<Field extends keyof Fields & string, Operator extends QueryAllowedOperator<Filters, Field>>(
			field: Field,
			operator: Operator,
			...values: QueryOperandArguments<QueryFieldInput<Fields[Field]>, Operator>
		): QueryCondition<Field, QueryFieldInput<Fields[Field]>, Operator> {
			const allowed = filters[field]?.find((candidate) => candidate.name === operator);
			if (allowed === undefined) throw new TypeError('The condition field or operator is not enabled by this query.');
			const count = allowed.value === 'none' ? 0 : 1;
			if (values.length !== count) throw new TypeError(`The ${operator} condition expects ${count} operand argument.`);
			// The generic conditional return is selected by the same operator that
			// controls the arguments. Runtime field validation belongs to create().
			return { field, operator, ...(values.length === 0 ? {} : { value: values[0] }) } as QueryCondition<
				Field,
				QueryFieldInput<Fields[Field]>,
				Operator
			>;
		},
		create: async (value = {}) => {
			const result = await safeCreate(definition, value);
			if (result.success) return result.value;
			throw new QueryValidationError(result.issues);
		},
		safeCreate: (value = {}) => safeCreate(definition, value),
		encode: (value: QueryValue<Fields>) => encode(definition, value),
		normalize: (value: QueryValue<Fields>) => normalize(value, definition),
		stringify: (value: QueryValue<Fields>) => stringify(definition, value),
		inspect: (value: QueryValue<Fields>) => inspect(value, definition),
		document: () => document(definition),
		requirements: () => requirements(definition),
		validateAdapter: (capabilities: QueryAdapterCapabilities) => validateAdapter(definition, capabilities),
	};
	return Object.freeze(definition);
}

/** Reject unsupported projection targets instead of returning another draft silently. */
function assertTarget(target: string): asserts target is 'draft-2020-12' | 'draft-07' {
	if (target !== 'draft-2020-12' && target !== 'draft-07') {
		throw new TypeError(`Unsupported query JSON Schema target ${JSON.stringify(target)}.`);
	}
}
