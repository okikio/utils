/** Public report data and calculation contracts. @module */
import type { MeasuresType } from './measure.ts';
import type { CalculationType } from './reduce.ts';
import type { PeriodType } from './window.ts';

export type { AggregationDefinition, Budgets, DefinitionOptions, FieldName, FilterType } from './definition.ts';
export type { MeasureDescriptor, MeasuresType, MeasureType, NumericOptions, ValueLimitOptions } from './measure.ts';
export type {
	Accumulator,
	CalculationType,
	FrequencyType,
	HistogramType,
	LatestValue,
	RecordOptions,
} from './reduce.ts';
export type { QuantityType, RationalType } from './quantity.ts';
export type {
	CalendarUnit,
	CalendarWindowType,
	PeriodType,
	ReportingWindowType,
	WindowOptions,
	WindowType,
} from './window.ts';

/** One calculation states precisely which selected group contributions it used. */
export interface MeasureResult<Measure extends MeasuresType[string] = MeasuresType[string]> {
	/** Null arithmetic results mean no eligible values or a zero total weight. */
	readonly value: CalculationType<Measure>;
	/** Selected records assigned to this group, including incomplete records. */
	readonly received: number;
	/** Contributions accepted by this calculation. */
	readonly included: number;
	/** Missing, invalid or incompatible values skipped by this calculation. */
	readonly incomplete: number;
	/** Exact means exact over included contributions; it does not imply source completeness. */
	readonly accuracy: 'exact' | 'floating-point';
}
/** One missing or invalid attribution field, counted within a reserved group. */
export interface AttributionIssue {
	/** Declared logical field that could not supply its attribution value. */
	readonly field: string;
	/** Grouping and window time have separate attribution requirements. */
	readonly role: 'group' | 'time';
	/** Missing values are absent or undefined; invalid values fail the field or time contract. */
	readonly reason: 'missing' | 'invalid';
	/** Selected records with this issue in this group; overlapping windows count separately. */
	readonly records: number;
}
/**
 * An ordinary group, cardinality overflow or incomplete attribution. Reserved
 * kinds cannot collide with user dimension values. Unattributed groups preserve
 * eligible calculations and summarize issues without retaining source records.
 */
export type GroupResult<Measures extends MeasuresType = MeasuresType> =
	& {
		/** Logical fields and their validated values. Empty for reserved groups. */
		readonly dimensions: Readonly<Record<string, unknown>>;
		/** Half-open interval; absent for unwindowed reports or unavailable window time. */
		readonly period?: PeriodType;
		/** Each named calculation preserves its result shape. */
		readonly measures: { readonly [Name in keyof Measures]: MeasureResult<Measures[Name]> };
	}
	& (
		| {
			/** Complete attribution, or a reserved group after the ordinary group limit fills. */
			readonly kind: 'group' | 'overflow';
		}
		| {
			/** One or more grouping or required window-time fields are unavailable. */
			readonly kind: 'unattributed';
			/** Bounded by declared attribution fields and the two reason codes. */
			readonly issues: readonly AttributionIssue[];
		}
	);
/** A bounded reference evaluation with collection quality stated independently from arithmetic accuracy. */
export interface AggregationResult<Measures extends MeasuresType = MeasuresType> {
	/** Name copied from the definition that produced this result. */
	readonly id: string;
	/** Revision of the calculation used. */
	readonly version: number;
	/** Ordinary and reserved groups with their measures. */
	readonly groups: readonly GroupResult<Measures>[];
	/** Counts how the report used the supplied readings. */
	readonly coverage: Readonly<{
		/** Number of supplied records. Retries are not deduplicated by this evaluator. */
		received: number;
		/** Records excluded by a false filter. */
		filtered: number;
		/** Records excluded by an unknown filter outcome. */
		unknown: number;
		/** Records contributing to at least one calculation, counted once across overlapping windows. */
		included: number;
		/** Records with incomplete grouping, ordering or calculation fields; may overlap included. */
		incomplete: number;
		/** Selected records missing valid grouping or window time, counted once across windows. */
		unattributed: number;
	}>;
	/** Reports the number of groups and whether the group limit was reached. */
	readonly grouping: Readonly<{
		/** Whether at least one record used a reserved overflow group. */
		overflowed: boolean;
		/** Actual ordinary groups, bounded across all windows. */
		groups: number;
	}>;
}
/** Evaluation has caller-owned cancellation and no background work after its promise settles. */
export interface EvaluateOptions {
	/** Abort checks occur before input admission and after asynchronous validation. */
	readonly signal?: AbortSignal;
}

export type {
	CollectionOperator,
	CollectionPath,
	CollectionSelection,
	FilterPolicy,
	SelectionCollection,
	SelectionCollectionInput,
	SelectionCollections,
	SelectionExpression,
	SelectionInput,
	SelectionInputFilter,
	SelectionSource,
	SelectionValue,
} from '@okikio/query/selection';
export type { QueryValueLimits } from '@okikio/query/value';
export type { DurationInput } from '@okikio/duration';

export type {
	QueryField,
	QueryFields,
	QueryFilter,
	QueryFilters,
	QueryInputFilter,
	QueryOperatorName,
} from '@okikio/query';
export type { QueryExpression, QueryExpressionKind } from '@okikio/query/expression';

export type {
	QueryAllowedOperator,
	QueryCondition,
	QueryFieldInput,
	QueryFieldValue,
	QueryOperator,
} from '@okikio/query';
export type { QueryBooleanExpression } from '@okikio/query/expression';
