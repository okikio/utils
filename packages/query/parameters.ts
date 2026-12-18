import type { DurationInput } from '@okikio/duration';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Input as SchemaInput, Output as SchemaOutput } from '@okikio/schema';

/** Query field schema and public documentation metadata. */
export interface QueryField<Schema extends StandardSchemaV1 = StandardSchemaV1> {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'query-field';
	/** Standard Schema that validates and converts this field before provider work. */
	readonly schema: Schema;
	/** Caller-authored explanation used by query documentation. */
	readonly description?: string;
	/** Whether clients may request this field in a sparse projection. */
	readonly selectable: boolean;
	/** Whether clients may place this field in the ordered sort list. */
	readonly sortable: boolean;
	/**
	 * Inline JSON Schema for HTTP documentation when inference cannot describe this field.
	 *
	 * wireSchema() copies it into independent parameter schemas and rejects resource
	 * IDs, anchors and references. This metadata does not replace field validation.
	 */
	readonly jsonSchema?: unknown;
	/** Explicit JSON Schema for parsed field output; never inferred from a differently typed wire input override. */
	readonly outputJsonSchema?: unknown;
	/** Optional synchronous inverse from validated output to a wire-compatible field input. */
	encode?(value: SchemaOutput<Schema>): SchemaInput<Schema>;
}

/** Input accepted by {@link field}. */
export interface QueryFieldOptions<Schema extends StandardSchemaV1 = StandardSchemaV1> {
	/** Caller-authored explanation used by query documentation. */
	readonly description?: string;
	/** Whether clients may request this field in a sparse projection. */
	readonly selectable?: boolean;
	/** Whether clients may place this field in the ordered sort list. */
	readonly sortable?: boolean;
	/**
	 * Inline JSON Schema for HTTP documentation when inference cannot describe this field.
	 *
	 * wireSchema() copies it into independent parameter schemas and rejects resource
	 * IDs, anchors and references. This metadata does not replace field validation.
	 */
	readonly jsonSchema?: unknown;
	/** Explicit JSON Schema for parsed field output; never inferred from a differently typed wire input override. */
	readonly outputJsonSchema?: unknown;
	/**
	 * Convert a validated operand back to schema input before URL encoding.
	 * Required for reversible links when a transform cannot read its own output.
	 * Return a supported scalar synchronously; list operators apply this per item.
	 */
	encode?(value: SchemaOutput<Schema>): SchemaInput<Schema>;
}

/** Named public field collection. */
export type QueryFields = Readonly<Record<string, QueryField>>;

/** Value type emitted by one query field. */
export type QueryFieldValue<Field extends QueryField> = SchemaOutput<Field['schema']>;

/** Authoring value before a field schema transforms it into its output value. */
export type QueryFieldInput<Field extends QueryField> = SchemaInput<Field['schema']>;

/** Built-in filter operator names. */
export type QueryOperatorName =
	| 'eq'
	| 'ne'
	| 'gt'
	| 'gte'
	| 'lt'
	| 'lte'
	| 'between'
	| 'in'
	| 'nin'
	| 'contains'
	| 'icontains'
	| 'startsWith'
	| 'endsWith'
	| 'isNull'
	| 'isNotNull';

/** Immutable query operator definition. */
export interface QueryOperator<Name extends QueryOperatorName = QueryOperatorName> {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'query-operator';
	/** Stable identity of this operator definition. */
	readonly id: `query:${Name}`;
	/** Public field or operator name used in the URL grammar. */
	readonly name: Name;
	/** Validated operand or typed operand list; nullary operators omit it. */
	readonly value: 'none' | 'one' | 'many' | 'pair';
	/** Caller-authored explanation used by query documentation. */
	readonly description: string;
}

/** Allowed filter operators by public field. */
export type QueryFilters<Fields extends QueryFields> = Readonly<
	Partial<Record<keyof Fields & string, readonly QueryOperator[]>>
>;

/** Boolean composition supported by a definition or provider adapter. */
export type QueryExpressionKind = 'all' | 'any' | 'not';

/** Sort direction. */
export type QuerySortDirection = 'asc' | 'desc';

/** Static default sort entry. */
export interface QueryOrder<Field extends string = string> {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'query-order';
	/** Public schema field selected by this condition or sort. */
	readonly field: Field;
	/** Ascending or descending order; sort entry order remains significant. */
	readonly direction: QuerySortDirection;
	/** Whether this sort makes cursor traversal stable when earlier sort values tie. */
	readonly tiebreaker: boolean;
}

/** Cursor query parameter names. */
export interface CursorPaginationParameters {
	/** Public URL parameter name for the opaque cursor. */
	readonly cursor: string;
	/** Public URL parameter name for page size. */
	readonly limit: string;
}

/** Offset/page query parameter names. */
export interface OffsetPaginationParameters {
	/** Public URL parameter name for the zero-based offset. */
	readonly offset: string;
	/** Public URL parameter name for page size. */
	readonly limit: string;
	/** Public URL parameter name for the one-based page. */
	readonly page: string;
	/** Public URL parameter name for page size in page syntax. */
	readonly perPage: string;
}

/** Cursor pagination policy. */
export interface CursorPaginationDefinition {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'query-pagination';
	/** Pagination mode selected by this static policy. */
	readonly type: 'cursor';
	/** Page size used when the client omits it; must fall within the configured bounds. */
	readonly defaultLimit: number;
	/** Largest accepted page size, preventing an unbounded client read. */
	readonly maximumLimit: number;
	/** Smallest accepted page size. */
	readonly minimumLimit: number;
	/** Positive fixed cursor lifetime. Records, ISO text, and Temporal durations work; calendar years/months reject. */
	readonly ttl?: DurationInput;
	/** Explicit URL parameter names; defaults are resolved when the policy is authored. */
	readonly parameters: CursorPaginationParameters;
}

/** Offset pagination policy, including page-number syntax. */
export interface OffsetPaginationDefinition {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'query-pagination';
	/** Pagination mode selected by this static policy. */
	readonly type: 'offset';
	/** Page size used when the client omits it; must fall within the configured bounds. */
	readonly defaultLimit: number;
	/** Largest accepted page size, preventing an unbounded client read. */
	readonly maximumLimit: number;
	/** Smallest accepted page size. */
	readonly minimumLimit: number;
	/** Largest accepted offset; the provider still owns the cost of skipping rows. */
	readonly maximumOffset: number;
	/** Wire spelling emitted for default offset pagination: offset/limit or page/per_page. */
	readonly defaultStyle: 'offset' | 'page';
	/** Explicit URL parameter names; defaults are resolved when the policy is authored. */
	readonly parameters: OffsetPaginationParameters;
}

/** Explicitly supported pagination modes for one endpoint. */
export interface PaginationModesDefinition {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'query-pagination-modes';
	/** Pagination mode selected by this static policy. */
	readonly type: 'modes';
	/** Mode used when the request has no explicit pagination selector. */
	readonly default: 'cursor' | 'offset';
	/** Opaque cursor token; only its codec interprets or authenticates the payload. */
	readonly cursor?: CursorPaginationDefinition;
	/** Zero-based start of the requested result window. */
	readonly offset?: OffsetPaginationDefinition;
}

/** Supported pagination definitions. */
export type QueryPaginationDefinition =
	| CursorPaginationDefinition
	| OffsetPaginationDefinition
	| PaginationModesDefinition;

/** Input accepted by {@link cursor}. */
export interface CursorPaginationOptions {
	/** Page size used when the client omits it; must fall within the configured bounds. */
	readonly defaultLimit?: number;
	/** Largest accepted page size, preventing an unbounded client read. */
	readonly maximumLimit?: number;
	/** Smallest accepted page size. */
	readonly minimumLimit?: number;
	/** Positive fixed cursor lifetime. Records, ISO text, and Temporal durations work; calendar years/months reject. */
	readonly ttl?: DurationInput;
	/** Explicit URL parameter names; defaults are resolved when the policy is authored. */
	readonly parameters?: Partial<CursorPaginationParameters>;
}

/** Input accepted by {@link offset}. */
export interface OffsetPaginationOptions {
	/** Page size used when the client omits it; must fall within the configured bounds. */
	readonly defaultLimit?: number;
	/** Largest accepted page size, preventing an unbounded client read. */
	readonly maximumLimit?: number;
	/** Smallest accepted page size. */
	readonly minimumLimit?: number;
	/** Largest accepted offset; the provider still owns the cost of skipping rows. */
	readonly maximumOffset?: number;
	/** Wire spelling emitted for default offset pagination: offset/limit or page/per_page. */
	readonly defaultStyle?: 'offset' | 'page';
	/** Explicit URL parameter names; defaults are resolved when the policy is authored. */
	readonly parameters?: Partial<OffsetPaginationParameters>;
}

/** Input accepted by {@link pagination}. */
export interface PaginationModesOptions {
	/** Mode used when the request has no explicit pagination selector. */
	readonly default?: 'cursor' | 'offset';
	/** Opaque cursor token; only its codec interprets or authenticates the payload. */
	readonly cursor?: CursorPaginationDefinition;
	/** Zero-based start of the requested result window. */
	readonly offset?: OffsetPaginationDefinition;
}

/** One allowed JSON:API sparse-fieldset resource. */
export interface QueryFieldsetDefinition {
	/** Public field declarations or sparse projection; hidden fields remain unavailable to clients. */
	readonly fields: readonly string[];
	/** Caller-authored explanation used by query documentation. */
	readonly description?: string;
}

/** Authoring value accepted for a resource fieldset. */
export type QueryFieldsetInput = readonly string[] | QueryFieldsetDefinition;

/** Named sparse-fieldset resource collection. */
export type QueryFieldsets = Readonly<Record<string, QueryFieldsetDefinition>>;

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
