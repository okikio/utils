/** Typed selection contracts independent of paging, ordering or storage. @module */
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { FilterPolicy, QueryDefinitionInput } from '../definition.ts';
import type { QueryExpression } from '../expression.ts';
import type { QueryFieldInput, QueryFields } from '../fields.ts';
import type {
	QueryAllowedOperator,
	QueryCondition,
	QueryFilter,
	QueryFilters,
	QueryInputFilter,
	QueryOperandArguments,
} from '../filters.ts';
import type { QueryOperatorName } from '../operators.ts';
import type { QueryParseResult } from '../validation.ts';
import type { QueryAdapterIssue } from '../description/adapter.ts';

/** Three-valued result. Unknown is not included when selecting matching records. */
export type { QueryTruth } from '../expression.ts';
import type { QueryTruth } from '../expression.ts';

/** Presence is separate from validation; a present undefined value remains present. */
export type QueryFieldResult =
	| Readonly<{ status: 'present'; value: unknown }>
	| Readonly<{ status: 'missing' }>
	| Readonly<{ status: 'invalid' }>;

/** Collection comparison evaluates the complete child filter on each same element. */
export type CollectionOperator = 'some' | 'every' | 'none';

/** Checked collection leaf. Its children belong to the named collection's selection. */
export interface SelectionCollection {
	/** A collection leaf shares the existing Boolean expression representation. */
	readonly kind: 'collection';
	/** Public collection name, resolved by the enclosing definition. */
	readonly collection: string;
	/** Empty collections match every and none; they do not match some. */
	readonly operator: CollectionOperator;
	/** Conditions on one element, not independent flattened field matches. */
	readonly filter: SelectionExpression;
}

/** Checked field or collection conditions under the shared Boolean tree. */
export type SelectionExpression<Fields extends QueryFields = QueryFields> = QueryExpression<
	QueryFilter<Fields> | SelectionCollection
>;

/** Checked selection data contains no page, sort or projection. */
export interface SelectionValue<Fields extends QueryFields = QueryFields> {
	/** Omission includes every record. Evaluation still owns no data source. */
	readonly filter?: SelectionExpression<Fields>;
}

/** Common immutable metadata; concrete definitions retain their exact field and collection types. */
export interface SelectionSource extends StandardSchemaV1<unknown, SelectionValue>, FilterPolicy {
	/** Recognizes a selection; runtime ownership is checked separately. */
	readonly kind: 'query-selection';
	/** Element contracts, optionally with an explicit own-property path. */
	readonly collections: SelectionCollections;
	/** Maximum array slots visited while evaluating one record across all collections. */
	readonly maximumCollectionItems: number;
}

/** Reuse a child selection at a path different from its public collection name. */
export interface CollectionPath<Definition extends SelectionSource = SelectionSource> {
	/** The same child selection can be reused under several collection names. */
	readonly selection: Definition;
	/** Defaults to the literal public collection name. */
	readonly path?: readonly (string | number)[];
}

/** A direct definition uses the collection name as its literal property key. */
export type SelectionCollections = Readonly<Record<string, SelectionSource | CollectionPath>>;

/** Obtain a collection's exact child contract without widening its fields. */
export type CollectionSelection<Value> = Value extends CollectionPath<infer Definition> ? Definition
	: Extract<Value, SelectionSource>;

/** Typed authored collection leaf. Broad structural contracts stop recursive inference here. */
export type SelectionCollectionInput<Collections extends SelectionCollections> = string extends keyof Collections
	? SelectionCollection
	: {
		readonly [Name in keyof Collections & string]: Readonly<{
			kind: 'collection';
			collection: Name;
			operator: CollectionOperator;
			filter: QueryExpression<
				SelectionInputFilter<
					CollectionSelection<Collections[Name]>['fields'],
					CollectionSelection<Collections[Name]>['filters'],
					CollectionSelection<Collections[Name]>['collections']
				>
			>;
		}>;
	}[keyof Collections & string];

/** Field operands use schema input types; nested fields stay in their own selection. */
export type SelectionInputFilter<
	Fields extends QueryFields,
	Filters extends QueryFilters<Fields>,
	Collections extends SelectionCollections = Readonly<Record<never, never>>,
> = QueryInputFilter<Fields, Filters> | SelectionCollectionInput<Collections>;

/** Semantic request accepted by create(), with the existing Boolean builders. */
export interface SelectionInput<
	Fields extends QueryFields,
	Filters extends QueryFilters<Fields>,
	Collections extends SelectionCollections = Readonly<Record<never, never>>,
> {
	/** Omission means no filtering, never a request for a default page. */
	readonly filter?: QueryExpression<SelectionInputFilter<Fields, Filters, Collections>>;
}

/** Author a selection by reusing query field, operator and resource-limit policies. */
export interface SelectionOptions<
	Fields extends QueryFields,
	Filters extends QueryFilters<Fields>,
	Collections extends SelectionCollections,
> extends
	Pick<
		QueryDefinitionInput<Fields, Filters>,
		| 'fields'
		| 'filters'
		| 'expressions'
		| 'maximumFilters'
		| 'maximumDepth'
		| 'maximumSiblings'
		| 'maximumParameters'
		| 'maximumValuesPerFilter'
		| 'maximumValueLength'
		| 'maximumValueDepth'
		| 'maximumValueNodes'
		| 'maximumValueBytes'
		| 'description'
	> {
	/** Parent fields may be empty when at least one child collection is declared. */
	readonly fields: Fields;
	/** Named element selections; omitted when the record has no queried collections. */
	readonly collections?: Collections;
	/** Shared per-record collection visit budget. @default 10000 */
	readonly maximumCollectionItems?: number;
}

/** Features an adapter explicitly implements for portable selections. */
export interface SelectionCapabilities {
	/** Exact implemented operations; a future operator is never implied. */
	readonly operators: readonly QueryOperatorName[];
	/** Omission supports conjunction only. */
	readonly expressions?: readonly ('all' | 'any' | 'not')[];
	/** Supports typed structured equality and list operands. */
	readonly structuredValues?: boolean;
	/** Resolves explicit paths using the same presence semantics. */
	readonly paths?: boolean;
	/** Implemented correlated collection predicates. */
	readonly collections?: readonly CollectionOperator[];
	/** Preserves unknown through composition and excludes it from matches. */
	readonly unknown?: boolean;
}

/** Complete portable selection semantics an adapter must preserve. */
export interface SelectionRequirements extends Required<SelectionCapabilities> {}

/** A capability mismatch is reported before the provider executes any work. */
export type SelectionAdapterResult =
	| Readonly<{ valid: true; requirements: SelectionRequirements }>
	| Readonly<{ valid: false; requirements: SelectionRequirements; issues: readonly QueryAdapterIssue[] }>;

/** Independently reusable selection. Definitions own no records, connections or timers. */
export interface SelectionDefinition<
	Fields extends QueryFields = QueryFields,
	Filters extends QueryFilters<Fields> = QueryFilters<Fields>,
	Collections extends SelectionCollections = Readonly<Record<never, never>>,
> extends
	Omit<SelectionSource, 'fields' | 'filters' | 'collections' | '~standard'>,
	StandardSchemaV1<unknown, SelectionValue<Fields>> {
	/** Reused query fields retain schema input and output inference. */
	readonly fields: Fields;
	/** Operators permitted for each declared field. */
	readonly filters: Filters;
	/** Reused child selections retain their exact contracts. */
	readonly collections: Collections;
	/** Optional human-readable purpose for documentation. */
	readonly description?: string;
	/** Construct typed authoring data; create() performs validation. */
	condition<Field extends keyof Fields & string, Operator extends QueryAllowedOperator<Filters, Field>>(
		field: Field,
		operator: Operator,
		...values: QueryOperandArguments<QueryFieldInput<Fields[Field]>, Operator>
	): QueryCondition<Field, QueryFieldInput<Fields[Field]>, Operator>;
	/** Copy authored expression data before async admission; schemas and grammar remain unchecked. */
	snapshot<const Filter extends NonNullable<SelectionInput<Fields, Filters, Collections>['filter']>>(
		filter: Filter,
	): Filter;
	/** At least one element satisfies the entire child expression. */
	some<Name extends keyof Collections & string>(
		name: Name,
		filter: QueryExpression<
			SelectionInputFilter<
				CollectionSelection<Collections[Name]>['fields'],
				CollectionSelection<Collections[Name]>['filters'],
				CollectionSelection<Collections[Name]>['collections']
			>
		>,
	): SelectionCollectionInput<Pick<Collections, Name>>;
	/** All elements satisfy the child expression; an empty collection matches. */
	every: SelectionDefinition<Fields, Filters, Collections>['some'];
	/** No element satisfies the child expression; unknown evidence remains unknown. */
	none: SelectionDefinition<Fields, Filters, Collections>['some'];
	/** Validate semantic input and retain checked operands owned by this definition. */
	create(input?: SelectionInput<Fields, Filters, Collections>): Promise<SelectionValue<Fields>>;
	/** Return structured validation issues without publishing a partial checked value. */
	safeCreate(input?: SelectionInput<Fields, Filters, Collections>): Promise<QueryParseResult<SelectionValue<Fields>>>;
	/** Read a filter-only URL or plain query parameter record. Page and sort keys reject. */
	parse(input: unknown): Promise<SelectionValue<Fields>>;
	/** Return structured issues for the same wire input as parse(). */
	safeParse(input: unknown): Promise<QueryParseResult<SelectionValue<Fields>>>;
	/** Encode checked data using field inverses and the bounded typed operand codec. */
	encode(value: SelectionValue<Fields>): URLSearchParams;
	/** Read an own field without invoking getters or applying a schema transform. */
	get(record: unknown, field: keyof Fields & string): QueryFieldResult;
	/** Evaluate against one record, retaining unknown for missing or invalid values. */
	evaluate(value: SelectionValue<Fields>, record: unknown): Promise<QueryTruth>;
	/** List the complete recursively required portable semantics. */
	requirements(): SelectionRequirements;
	/** Reject unsupported paths, values, predicates, operators or truth semantics. */
	validateAdapter(capabilities: SelectionCapabilities): SelectionAdapterResult;
}

export type { FilterPolicy } from '../definition.ts';
