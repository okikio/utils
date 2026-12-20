/**
 * Declare reusable record selection without pagination or a database.
 * Reuse query.field, the existing operators, and and/or/not. Add child selections
 * only when several conditions must describe the same collection element.
 * @module
 */
import * as record from '@okikio/collection/record';
import { create as queryDefinition } from '../definition/create.ts';
import { offset } from '../pagination/definition.ts';
import { assertFieldName } from '../fields.ts';
import type { QueryFields } from '../fields.ts';
import type { QueryFilters } from '../filters.ts';
import { QueryValidationError } from '../validation.ts';
import { register, state } from './state.ts';
import { get, path } from './read.ts';
import { safeCreate } from './validate.ts';
import { encode, safeParse } from './wire.ts';
import { evaluate } from './evaluate.ts';
import { requirements, validateAdapter } from './adapter.ts';
import { snapshot } from './snapshot.ts';
import type {
	CollectionOperator,
	CollectionPath,
	SelectionCollections,
	SelectionDefinition,
	SelectionOptions,
	SelectionSource,
	SelectionValue,
} from './types.ts';

/**
 * Define permitted record fields and comparisons. All Boolean groups are enabled
 * by default; field operators remain opt-in. Parent fields may be empty when
 * child collections are declared. Definitions acquire no resources.
 * create() validates authored conditions, parse() reads filter-only URLs, and
 * evaluate() compares one record. The caller owns iteration and data access.
 *
 * @example
 * ```ts
 * import * as query from '@okikio/query';
 * import * as schema from '@okikio/schema';
 * const Requests = query.selection({
 *   fields: { success: query.field(schema.boolean()) },
 *   filters: { success: [query.eq, query.isMissing] },
 * });
 * const pending = await Requests.create({ filter: Requests.condition('success', 'isMissing') });
 * console.log(await Requests.evaluate(pending, {})); // true
 * ```
 */
export function define<
	const Fields extends QueryFields,
	const Filters extends QueryFilters<Fields> = QueryFilters<Fields> & Readonly<Record<string, never>>,
	const Collections extends SelectionCollections = Readonly<Record<never, never>>,
>(options: SelectionOptions<Fields, Filters, Collections>): SelectionDefinition<Fields, Filters, Collections> {
	const maximumCollectionItems = options.maximumCollectionItems ?? 10_000;
	if (!Number.isSafeInteger(maximumCollectionItems) || maximumCollectionItems < 1) {
		throw new RangeError('maximumCollectionItems must be a positive safe integer.');
	}
	const authored = record.snapshot<SelectionCollections>(options.collections ?? {}, 'selection collections');
	const publicCollections: Record<string, SelectionSource | CollectionPath> = Object.create(null);
	const resolved: Record<string, Required<CollectionPath>> = Object.create(null);
	for (const [name, entry] of Object.entries(authored)) {
		assertFieldName(name);
		const source = 'selection' in entry ? entry.selection : entry;
		state(source);
		const selectedPath = 'selection' in entry ? entry.path : undefined;
		resolved[name] = Object.freeze({ selection: source, path: path(selectedPath ?? [name]) });
		publicCollections[name] = 'selection' in entry
			? Object.freeze({ selection: source, ...(selectedPath === undefined ? {} : { path: resolved[name]!.path }) })
			: source;
	}
	const core = queryDefinition({
		...options,
		expressions: options.expressions ?? ['all', 'any', 'not'],
		pagination: offset(),
	}, { allowEmptyFields: Object.keys(resolved).length > 0 });
	const collections = Object.freeze(publicCollections) as Collections;
	/** Keep child operands authored until the complete parent expression is admitted. */
	const collection = (operator: CollectionOperator) => (name: string, filter: unknown): unknown => {
		if (!Object.hasOwn(resolved, name)) throw new TypeError('The selection collection is not declared.');
		return { kind: 'collection', collection: name, operator, filter };
	};
	/** Preserve the precise public fields while the internal admission path handles unknown input. */
	const create = async (input: unknown = {}): Promise<SelectionValue<Fields>> => {
		const result = await safeCreate(definition, input);
		if (!result.success) throw new QueryValidationError(result.issues);
		return result.value as SelectionValue<Fields>;
	};
	const definition: SelectionDefinition<Fields, Filters, Collections> = {
		kind: 'query-selection',
		fields: core.fields,
		filters: core.filters,
		expressions: core.expressions,
		collections,
		maximumFilters: core.maximumFilters,
		maximumDepth: core.maximumDepth,
		maximumSiblings: core.maximumSiblings,
		maximumParameters: core.maximumParameters,
		maximumValuesPerFilter: core.maximumValuesPerFilter,
		maximumValueLength: core.maximumValueLength,
		maximumValueDepth: core.maximumValueDepth,
		maximumValueNodes: core.maximumValueNodes,
		maximumValueBytes: core.maximumValueBytes,
		maximumCollectionItems,
		...(options.description === undefined ? {} : { description: options.description }),
		condition: core.condition,
		snapshot: (filter) => snapshot(definition, filter),
		some: collection('some') as SelectionDefinition<Fields, Filters, Collections>['some'],
		every: collection('every') as SelectionDefinition<Fields, Filters, Collections>['every'],
		none: collection('none') as SelectionDefinition<Fields, Filters, Collections>['none'],
		create,
		safeCreate: async (input = {}) => {
			const result = await safeCreate(definition, input);
			return result.success ? { success: true, value: result.value as SelectionValue<Fields> } : result;
		},
		parse: async (input: unknown) => {
			const result = await safeParse(definition, input);
			if (!result.success) throw new QueryValidationError(result.issues);
			return result.value as SelectionValue<Fields>;
		},
		safeParse: async (input: unknown) => {
			const result = await safeParse(definition, input);
			return result.success ? { success: true, value: result.value as SelectionValue<Fields> } : result;
		},
		encode: (value) => encode(definition, value),
		get: (input, field) => get(definition, input, field),
		evaluate: (value, input) => evaluate(definition, value, input),
		requirements: () => requirements(definition),
		validateAdapter: (supported) => validateAdapter(definition, supported),
		'~standard': {
			version: 1,
			vendor: 'utils-query-selection',
			validate: async (input: unknown) => {
				const result = await safeCreate(definition, input);
				return result.success ? { value: result.value as SelectionValue<Fields> } : { issues: result.issues };
			},
		},
	};
	register(definition, { core, collections: Object.freeze(resolved) });
	return Object.freeze(definition);
}

export { evaluate } from './evaluate.ts';
export { get } from './read.ts';
export { snapshot } from './snapshot.ts';
export { capabilities, requirements, validateAdapter } from './adapter.ts';
export type {
	CollectionOperator,
	CollectionPath,
	CollectionSelection,
	FilterPolicy,
	QueryFieldResult,
	QueryTruth,
	SelectionAdapterResult,
	SelectionCapabilities,
	SelectionCollection,
	SelectionCollectionInput,
	SelectionCollections,
	SelectionDefinition,
	SelectionExpression,
	SelectionInput,
	SelectionInputFilter,
	SelectionOptions,
	SelectionRequirements,
	SelectionSource,
	SelectionValue,
} from './types.ts';
