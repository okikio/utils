/** Describe a query's fields, grammar and required provider semantics without acquiring a provider. @module */
import type { QueryFields, QueryPolicy } from '../types.ts';
import { paginationWireExamples } from '../pagination/definition.ts';

import type { QueryOperatorName } from '../operators.ts';
import type { QueryFieldsetDefinition } from '../fields.ts';
import type { QueryOrder } from '../sort.ts';
import type { QueryPaginationDefinition } from '../pagination/types.ts';
import type { QueryExpressionKind } from '../expression.ts';

/** JSON-safe query documentation. */
export interface QueryDocument {
	/** Caller-authored explanation used by query documentation. */
	readonly description?: string;
	/** Public field declarations or sparse projection; hidden fields remain unavailable to clients. */
	readonly fields: readonly Readonly<{
		/** Public field or operator name used in the URL grammar. */
		readonly name: string;
		/** Explicit own-property path; omitted names are literal keys. */
		readonly path?: readonly (string | number)[];
		/** Caller-authored explanation used by query documentation. */
		readonly description?: string;
		/** Whether clients may request this field in a sparse projection. */
		readonly selectable: boolean;
		/** Whether clients may place this field in the ordered sort list. */
		readonly sortable: boolean;
		/** Filter operations that this definition requires or the provider can honor. */
		readonly operators: readonly QueryOperatorName[];
	}>[];
	/** Allowed sparse field names grouped under explicit resource keys. */
	readonly fieldsets: Readonly<Record<string, QueryFieldsetDefinition>>;
	/** Authored default sorts in priority order, including the cursor tiebreaker. */
	readonly defaultOrder: readonly QueryOrder[];
	/** Enabled static modes or one validated request window; mixed client modes are rejected. */
	readonly pagination: QueryPaginationDefinition;
	/** Maximum filter leaves accepted before a request reaches field validators. */
	readonly maximumFilters: number;
	/** Maximum client-selected sorts; a stable cursor tiebreaker remains required. */
	readonly maximumSorts: number;
	/** Maximum selected fields across the requested projection. */
	readonly maximumSelectedFields: number;
	/** Maximum operands in one list filter, including tagged values. */
	readonly maximumValuesPerFilter: number;
	/** Maximum string or bigint text length accepted after decoding. */
	readonly maximumValueLength: number;
	/** Maximum nesting in each structured operand. */
	readonly maximumValueDepth: number;
	/** Maximum values and object keys in each operand. */
	readonly maximumValueNodes: number;
	/** Maximum UTF-8 bytes in each tagged operand. */
	readonly maximumValueBytes: number;
	/** Maximum URL parameters, counting repeated keys separately. */
	readonly maximumParameters: number;
	/** Maximum expression depth, including leaf conditions. */
	readonly maximumDepth: number;
	/** Maximum immediate children in one Boolean group. */
	readonly maximumSiblings: number;
	/** Enabled Boolean composition; omission at a provider boundary means conjunction only. */
	readonly expressions: readonly QueryExpressionKind[];
	/** Public projection used when the request does not select fields explicitly. */
	readonly defaultFields: readonly string[];
	/** Documented public URL grammar; runtime parsing enforces its full structural bounds. */
	readonly wire: Readonly<{
		/** Authored Boolean tree; leaf conditions carry field-schema-validated operands. */
		readonly filter: 'filter[field]=value / filter[field][operator]=value';
		/** Tree grammar or measured structural information for the authored expression. */
		readonly expression:
			'filter[$all][index][field][operator]=value / filter[$any][index][field][operator]=value / filter[$not][field][operator]=value';
		/** Validated operand or typed operand list; nullary operators omit it. */
		readonly value: 'raw scalar or comma list / ~json: typed scalar, array or object';
		/** Documented colon-delimited sort grammar. */
		readonly sort: 'sort=field:direction,field:direction';
		/** Public field declarations or sparse projection; hidden fields remain unavailable to clients. */
		readonly fields: 'fields=a,b / fields[resource]=a,b';
		/** Enabled static modes or one validated request window; mixed client modes are rejected. */
		readonly pagination: readonly string[];
	}>;
}

export { requirements, validateAdapter } from './adapter.ts';
export { inputSchema, integerParameter, wireSchema } from './wire.ts';
export { outputSchema } from './output.ts';

/** Create JSON-safe documentation for a query definition. */
export function document<Fields extends QueryFields>(definition: QueryPolicy<Fields>): QueryDocument {
	return Object.freeze({
		...(definition.description !== undefined ? { description: definition.description } : {}),
		fields: Object.freeze(
			Object.entries(definition.fields).map(([name, value]) =>
				Object.freeze({
					name,
					...(value.path === undefined ? {} : { path: value.path }),
					...(value.description !== undefined ? { description: value.description } : {}),
					selectable: value.selectable,
					sortable: value.sortable,
					operators: Object.freeze((definition.filters[name] ?? []).map((operator) => operator.name)),
				})
			),
		),
		fieldsets: definition.fieldsets,
		defaultOrder: definition.order,
		pagination: definition.pagination,
		maximumFilters: definition.maximumFilters,
		maximumSorts: definition.maximumSorts,
		maximumSelectedFields: definition.maximumSelectedFields,
		maximumValuesPerFilter: definition.maximumValuesPerFilter,
		maximumValueLength: definition.maximumValueLength,
		maximumValueDepth: definition.maximumValueDepth,
		maximumValueNodes: definition.maximumValueNodes,
		maximumValueBytes: definition.maximumValueBytes,
		maximumParameters: definition.maximumParameters,
		maximumDepth: definition.maximumDepth,
		maximumSiblings: definition.maximumSiblings,
		expressions: definition.expressions,
		defaultFields: definition.defaultFields,
		wire: Object.freeze({
			filter: 'filter[field]=value / filter[field][operator]=value',
			expression:
				'filter[$all][index][field][operator]=value / filter[$any][index][field][operator]=value / filter[$not][field][operator]=value',
			value: 'raw scalar or comma list / ~json: typed scalar, array or object',
			sort: 'sort=field:direction,field:direction',
			fields: 'fields=a,b / fields[resource]=a,b',
			pagination: Object.freeze(paginationWireExamples(definition.pagination)),
		}),
	});
}
