import type {
	QueryAdapterCapabilities,
	QueryAllowedOperator,
	QueryCondition,
	QueryFieldInput,
	QueryFields,
	QueryFilters,
	QueryOperandArguments,
	QueryValue,
} from './types.ts';
import { create } from './definition/create.ts';

import type { QueryExpressionKind } from './expression.ts';
import type { QueryOrder } from './sort.ts';
import type { QueryPaginationDefinition } from './pagination/types.ts';
import type { QueryFieldsetInput, QueryFieldsets } from './fields.ts';
import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@standard-schema/spec';
import type { QueryParseResult } from './validation.ts';
import type { QueryInput } from './authoring.ts';
import type { QueryInspection } from './normalize.ts';
import type { QueryDocument } from './description/mod.ts';
import type { QueryAdapterValidationResult, QueryRequirements } from './description/adapter.ts';

/** Complete storage-neutral query definition input. */
export interface QueryDefinitionInput<
	Fields extends QueryFields,
	Filters extends QueryFilters<Fields> = QueryFilters<Fields>,
> {
	/** Public field declarations or sparse projection; hidden fields remain unavailable to clients. */
	readonly fields: Fields;
	/** Declared operators by field; runtime queries retain their authored Boolean expression. */
	readonly filters?: Filters;
	/** Defaults to conjunction only for deployed flat-filter consumers. */
	readonly expressions?: readonly QueryExpressionKind[];
	/** Sort entries in priority order; canonical normalization does not reorder their priority. */
	readonly order?: readonly QueryOrder<keyof Fields & string>[];
	/** Enabled static modes or one validated request window; mixed client modes are rejected. */
	readonly pagination: QueryPaginationDefinition;
	/** Allowed sparse field names grouped under explicit resource keys. */
	readonly fieldsets?: Readonly<Record<string, QueryFieldsetInput>>;
	/** Maximum filter leaves accepted before a request reaches field validators. */
	readonly maximumFilters?: number;
	/** Maximum client-selected sorts; a stable cursor tiebreaker remains required. */
	readonly maximumSorts?: number;
	/** Maximum selected fields across the requested projection. */
	readonly maximumSelectedFields?: number;
	/** Maximum operands in one list filter, including tagged values. */
	readonly maximumValuesPerFilter?: number;
	/** Maximum string or bigint text length accepted after decoding. */
	readonly maximumValueLength?: number;
	/** Maximum nested value depth, independent of Boolean expression depth. @default 8 */
	readonly maximumValueDepth?: number;
	/** Maximum nodes and object keys in one structured operand. @default 1024 */
	readonly maximumValueNodes?: number;
	/** Maximum UTF-8 bytes in one tagged operand. @default 65536 */
	readonly maximumValueBytes?: number;
	/** Maximum URL parameters, counting repeated keys separately. */
	readonly maximumParameters?: number;
	/** Maximum expression depth, including leaf conditions. */
	readonly maximumDepth?: number;
	/** Maximum immediate children in one Boolean group. */
	readonly maximumSiblings?: number;
	/** Public projection used when the request does not select fields explicitly. */
	readonly defaultFields?: readonly (keyof Fields & string)[];
	/** Caller-authored explanation used by query documentation. */
	readonly description?: string;
}

/** Filtering fields and resource limits shared by selections and paginated queries. */
export interface FilterPolicy<
	Fields extends QueryFields = QueryFields,
	Filters extends QueryFilters<Fields> = QueryFilters<Fields>,
> {
	/** Public field declarations or sparse projection; hidden fields remain unavailable to clients. */
	readonly fields: Fields;
	/** Declared operators by field; runtime queries retain their authored Boolean expression. */
	readonly filters: Filters;
	/** Enabled Boolean composition; providers that omit this capability support conjunction only. */
	readonly expressions: readonly QueryExpressionKind[];
	/** Maximum filter leaves accepted before a request reaches field validators. */
	readonly maximumFilters: number;
	/** Maximum expression depth, including leaf conditions. */
	readonly maximumDepth: number;
	/** Maximum immediate children in one Boolean group. */
	readonly maximumSiblings: number;
	/** Maximum URL parameters, counting repeated keys separately. */
	readonly maximumParameters: number;
	/** Maximum operands in one list filter, including tagged values. */
	readonly maximumValuesPerFilter: number;
	/** Maximum string or bigint text length accepted after decoding. */
	readonly maximumValueLength: number;
	/** Maximum nested value depth, independent of Boolean expression depth. @default 8 */
	readonly maximumValueDepth: number;
	/** Maximum nodes and object keys in one structured operand. @default 1024 */
	readonly maximumValueNodes: number;
	/** Maximum UTF-8 bytes in one tagged operand. @default 65536 */
	readonly maximumValueBytes: number;
}

/** Runtime and documentation contract exposed by one query definition. */
export interface QueryDefinition<
	Fields extends QueryFields = QueryFields,
	Filters extends QueryFilters<Fields> = QueryFilters<Fields>,
> extends
	FilterPolicy<Fields, Filters>,
	StandardSchemaV1<unknown, QueryValue<Fields>>,
	StandardJSONSchemaV1<unknown, QueryValue<Fields>> {
	/**
	 * Validation consumes all supported wire containers. JSON output conversion
	 * describes the parsed structural type; input conversion throws because JSON
	 * Schema cannot express tagged operand decoding plus field validation.
	 */
	readonly '~standard':
		& StandardSchemaV1.Props<unknown, QueryValue<Fields>>
		& StandardJSONSchemaV1.Props<unknown, QueryValue<Fields>>;
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'query-definition';
	/** Sort entries in priority order; canonical normalization does not reorder their priority. */
	readonly order: readonly QueryOrder<keyof Fields & string>[];
	/** Enabled static modes or one validated request window; mixed client modes are rejected. */
	readonly pagination: QueryPaginationDefinition;
	/** Allowed sparse field names grouped under explicit resource keys. */
	readonly fieldsets: QueryFieldsets;
	/** Maximum client-selected sorts; a stable cursor tiebreaker remains required. */
	readonly maximumSorts: number;
	/** Maximum selected fields across the requested projection. */
	readonly maximumSelectedFields: number;
	/** Public projection used when the request does not select fields explicitly. */
	readonly defaultFields: readonly (keyof Fields & string)[];
	/** Caller-authored explanation used by query documentation. */
	readonly description?: string;
	/**
	 * Document URL parameter names, examples and parser budgets for HTTP tools.
	 * This document does not replace parsing or validate decoded tagged operands.
	 *
	 * Field schemas containing resource IDs, anchors or references reject because
	 * each HTTP parameter is documented independently. Supply inline jsonSchema
	 * metadata when a field validator projects a referenced resource.
	 */
	wireSchema(): Readonly<Record<string, unknown>>;
	/** Validate URLSearchParams or plain query data; throw QueryValidationError on rejected input. */
	parse(input: unknown): Promise<QueryValue<Fields>>;
	/** Validate the same input while returning structured issues instead of throwing. */
	safeParse(input: unknown): Promise<QueryParseResult<QueryValue<Fields>>>;
	/** Author a typed condition. Validation occurs when create() consumes the complete request. */
	condition<Field extends keyof Fields & string, Operator extends QueryAllowedOperator<Filters, Field>>(
		field: Field,
		operator: Operator,
		...values: QueryOperandArguments<QueryFieldInput<Fields[Field]>, Operator>
	): QueryCondition<Field, QueryFieldInput<Fields[Field]>, Operator>;
	/** Validate semantic input, apply defaults, and return the same QueryValue used by URL parsing. */
	create(input?: QueryInput<Fields, Filters>): Promise<QueryValue<Fields>>;
	/** Validate semantic input while returning structured issues instead of QueryValidationError. */
	safeCreate(input?: QueryInput<Fields, Filters>): Promise<QueryParseResult<QueryValue<Fields>>>;
	/** Encode a validated query while preserving authored ordering and pagination spelling. */
	encode(value: QueryValue<Fields>): URLSearchParams;
	/** Return a separate canonical query, preserving scalar types and sort priority. */
	normalize(value: QueryValue<Fields>): QueryValue<Fields>;
	/** Encode canonical query identity as an ordinary URL string; this is not a cryptographic digest. */
	stringify(value: QueryValue<Fields>): string;
	/** Return the authored tree, its measured bounds and a separate normalized projection. */
	inspect(value: QueryValue<Fields>): QueryInspection<Fields>;
	/** Describe public fields, wire forms, capabilities and budgets without contacting a provider. */
	document(): QueryDocument;
	/** List semantics that a provider must honor for this definition. */
	requirements(): QueryRequirements;
	/** Compare declared provider capabilities and reject any semantic downgrade. */
	validateAdapter(capabilities: QueryAdapterCapabilities): QueryAdapterValidationResult;
}

/**
 * Read-only query policy consumed by parsers, URL codecs, and adapter inspection.
 * It derives from the definition's single contract and omits authoring methods,
 * so a parser does not need to depend on a particular author's generic helpers.
 */
export type QueryPolicy<Fields extends QueryFields = QueryFields> = Pick<
	QueryDefinition<Fields>,
	| 'fields'
	| 'filters'
	| 'expressions'
	| 'order'
	| 'pagination'
	| 'fieldsets'
	| 'maximumFilters'
	| 'maximumSorts'
	| 'maximumSelectedFields'
	| 'maximumValuesPerFilter'
	| 'maximumValueLength'
	| 'maximumValueDepth'
	| 'maximumValueNodes'
	| 'maximumValueBytes'
	| 'maximumParameters'
	| 'maximumDepth'
	| 'maximumSiblings'
	| 'defaultFields'
	| 'description'
>;

/**
 * Declare allowed fields, comparisons, sorts, page modes, and input budgets.
 * The result parses HTTP parameters and creates the same checked QueryValue
 * from typed expressions. Definitions own no data source or live resource.
 * Field schemas may validate asynchronously and transform input operands.
 *
 * @example Share one allowed search between links and programmatic callers
 * ```ts
 * import { define, field, offset } from '@okikio/query/definition';
 * import { eq } from '@okikio/query/operators';
 * import * as schema from '@okikio/schema';
 * const Search = define({
 *   fields: { name: field(schema.string()) },
 *   filters: { name: [eq] },
 *   pagination: offset(),
 * });
 * const value = await Search.create({ filter: Search.condition('name', 'eq', 'Ada') });
 * const same = await Search.parse(Search.encode(value));
 * ```
 */
export function define<
	const Fields extends QueryFields,
	const Filters extends QueryFilters<Fields> = QueryFilters<Fields> & Readonly<Record<string, never>>,
>(
	input: QueryDefinitionInput<Fields, Filters>,
): QueryDefinition<Fields, Filters> {
	return create(input);
}

/** Return whether a value is a collection-query definition. */
export function is(value: unknown): value is QueryDefinition<QueryFields> {
	return typeof value === 'object' && value !== null &&
		(value as { readonly kind?: unknown }).kind === 'query-definition';
}

// These declarations compose a complete search contract without the root facade.
export { field } from './fields.ts';
export { asc, desc } from './sort.ts';
export { cursor, offset, pagination, paginationParameters } from './pagination/definition.ts';
export { document, requirements, validateAdapter } from './description/mod.ts';
export { QueryValidationError } from './validation.ts';
