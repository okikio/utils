/** Define grouped calculations over existing query selection contracts. @module */
import * as record from '@okikio/collection/record';
import { snapshot } from '@okikio/query/selection';
import { prepare as prepareMeasure } from './measure.ts';
import type { MeasuresType, MeasureType } from './measure.ts';
import { prepare as prepareWindow } from './window.ts';
import type { ReportingWindowType } from './window.ts';

/** Only declared logical fields can participate in a report. */
export type FieldName<Source extends import('@okikio/query/selection').SelectionSource> = Extract<
	keyof Source['fields'],
	string
>;
/** A report reuses the selection's field/operator and collection authoring types. */
export type FilterType<Source extends import('@okikio/query/selection').SelectionSource> =
	import('@okikio/query/selection').SelectionInput<
		Source['fields'],
		Source['filters'],
		Source['collections']
	>['filter'];
/** Explicit resource budgets bound materialized groups and exact retained samples. */
export interface Budgets {
	/** Ordinary groups across the report; overflow and unattributed groups are separate per window. @default 1024 */
	readonly maximumGroups?: number;
	/** Real windows, including reserved groups; one group for unavailable time is separate. @default 1024 */
	readonly maximumWindows?: number;
	/** Maximum input records before evaluation fails without returning partial results. @default 1000000 */
	readonly maximumRecords?: number;
	/** Retained category entries, samples and histogram buckets across all group kinds. @default 100000 */
	readonly maximumRetainedValues?: number;
}
/** A report reads logical fields; physical tables and delivery policies belong to its caller. */
export interface DefinitionOptions<
	Source extends import('@okikio/query/selection').SelectionSource,
	Measures extends MeasuresType,
> extends Budgets {
	/** Application-owned identity of this calculation. */
	readonly id: string;
	/** Revision of calculation meaning, independent of source or pricing revisions. @default 1 */
	readonly version?: number;
	/** Existing selection supplies schemas, field paths and allowed filters. */
	readonly selection: Source;
	/** Omission includes every supplied record, subject to field eligibility. */
	readonly filter?: FilterType<Source>;
	/** Missing or invalid dimensions use an unattributed group; omitted means no dimension grouping. */
	readonly groupBy?: readonly FieldName<Source>[];
	/** Related calculations share one scan and one grouping operation. */
	readonly measures: {
		readonly [Name in keyof Measures]: Measures[Name] & {
			readonly field?: FieldName<Source>;
			readonly weight?: FieldName<Source>;
		};
	};
	/** Optional elapsed or calendar event-time window. */
	readonly window?: ReportingWindowType;
	/** Millisecond event-time field, required for windows or last(). */
	readonly time?: FieldName<Source>;
	/** Stable event ordering key, required for last() at equal timestamps. */
	readonly key?: FieldName<Source>;
}
/** Immutable description; evaluating it creates a separate state owner. */
export interface AggregationDefinition<
	Source extends import('@okikio/query/selection').SelectionSource = import('@okikio/query/selection').SelectionSource,
	Measures extends MeasuresType = MeasuresType,
> extends Required<Budgets> {
	/** Identifies a report definition when passed alongside other declarations. */
	readonly kind: 'aggregation';
	/** Application-owned name for this report. */
	readonly id: string;
	/** Revision of the report calculation. */
	readonly version: number;
	/** Field and filter rules used to interpret input records. */
	readonly selection: Source;
	/** Each read returns an independent copy of authored operands. */
	readonly filter?: FilterType<Source>;
	/** Logical columns that determine where each reading appears. */
	readonly groupBy: readonly FieldName<Source>[];
	/** Named calculations available in each group. */
	readonly measures: Measures;
	/** Elapsed-time window, when the report groups by event time. */
	readonly window?: ReportingWindowType;
	/** Source column containing a millisecond timestamp. */
	readonly time?: FieldName<Source>;
	/** Stable tie-breaker for observations with the same event time. */
	readonly key?: FieldName<Source>;
}

/**
 * Describe a report without consuming records or acquiring a recipient. Field
 * references and resource budgets are checked now; async filter schemas are
 * checked by evaluate() before the input iterator is opened.
 */
export function define<
	const Source extends import('@okikio/query/selection').SelectionSource,
	const Measures extends MeasuresType,
>(
	options: DefinitionOptions<Source, Measures>,
): AggregationDefinition<Source, Measures> {
	if (typeof options.id !== 'string' || options.id.length === 0 || options.id.length > 512) {
		throw new TypeError('An aggregation requires a bounded nonempty id.');
	}
	const selection = options.selection;
	if (selection.kind !== 'query-selection') throw new TypeError('An aggregation requires a query selection.');
	const groupBy = [...(options.groupBy ?? [])];
	if (groupBy.length > 32 || new Set(groupBy).size !== groupBy.length) {
		throw new RangeError('Group fields must be unique and contain at most 32 entries.');
	}
	for (const field of groupBy) declared(field);
	if (options.time !== undefined) declared(options.time);
	if (options.key !== undefined) declared(options.key);
	const input = record.snapshot(options.measures, 'Aggregation measures');
	const entries = Object.entries(input);
	if (entries.length === 0 || entries.length > 32) {
		throw new RangeError('An aggregation requires one to 32 named measures.');
	}
	const measures: Record<string, MeasureType> = Object.create(null);
	for (const [name, authored] of entries) {
		if (name.length === 0 || name.length > 512) throw new TypeError('A measure requires a bounded nonempty name.');
		const measure = prepareMeasure(authored);
		if (measure.field !== undefined) declared(measure.field);
		if ('weight' in measure) declared(measure.weight);
		if (measure.kind !== 'count' && measure.field === undefined) {
			throw new TypeError('A report calculation requires a field; only count() can count whole records.');
		}
		if (measure.kind === 'last' && (options.time === undefined || options.key === undefined)) {
			throw new TypeError('last() requires explicit time and key fields.');
		}
		measures[name] = measure;
	}
	const window = options.window === undefined ? undefined : prepareWindow(options.window);
	if (window !== undefined && options.time === undefined) throw new TypeError('A window requires an event-time field.');
	const filter = options.filter === undefined ? undefined : snapshot(selection, options.filter);
	return Object.freeze({
		kind: 'aggregation',
		id: options.id,
		version: budget(options.version ?? 1, 'version'),
		selection,
		get filter() {
			return filter === undefined ? undefined : snapshot(selection, filter) as FilterType<Source>;
		},
		groupBy: Object.freeze(groupBy),
		measures: Object.freeze(measures) as Measures,
		...(window === undefined ? {} : { window }),
		...(options.time === undefined ? {} : { time: options.time }),
		...(options.key === undefined ? {} : { key: options.key }),
		maximumGroups: budget(options.maximumGroups ?? 1024, 'maximumGroups'),
		maximumWindows: budget(options.maximumWindows ?? 1024, 'maximumWindows'),
		maximumRecords: budget(options.maximumRecords ?? 1_000_000, 'maximumRecords'),
		maximumRetainedValues: budget(options.maximumRetainedValues ?? 100_000, 'maximumRetainedValues'),
	});
	/** Resolve logical fields without accepting inherited object names. */
	function declared(field: string): void {
		if (!Object.hasOwn(selection.fields, field)) {
			throw new TypeError(`Aggregation field ${field} is not declared by its selection.`);
		}
	}
}
/** Keep all materialization budgets positive and bounded even for untyped callers. */
function budget(value: number, name: string): number {
	if (!Number.isSafeInteger(value) || value < 1 || value > 100_000_000) {
		throw new RangeError(`${name} must be a positive integer no greater than 100000000.`);
	}
	return value;
}
