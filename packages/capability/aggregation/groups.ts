/** Bounded group ownership, reserved attribution and reduction materialization. @module */
import type { SelectionSource } from '@okikio/query/selection';
import { copyValue, valueKey } from '@okikio/query/value';
import type { AggregationDefinition } from './definition.ts';
import type { MeasuresType } from './measure.ts';
import { accumulate } from './reduce.ts';
import type { Accumulator, RecordOptions } from './reduce.ts';
import type { PeriodType } from './window.ts';
import type { AggregationResult, AttributionIssue, GroupResult, MeasureResult } from './types.ts';

/** One eligible contribution is shared by every window containing its source record. */
export interface Contribution {
	readonly value: unknown;
	readonly options: RecordOptions;
}
/** An attribution failure is counted once for each destination group. */
export type AttributionProblem = Omit<AttributionIssue, 'records'>;
/** Completeness counters belong to the group that owns the reduction. */
interface Calculation {
	readonly state: Accumulator;
	received: number;
	incomplete: number;
}
/** Mutable issue counts are copied before they leave the group owner. */
interface IssueCount extends AttributionProblem {
	records: number;
}
/** Groups retain reductions rather than complete source records. */
interface GroupValues {
	readonly dimensions: Readonly<Record<string, unknown>>;
	readonly period?: PeriodType;
	readonly measures: Readonly<Record<string, Calculation>>;
}
/** Only incomplete attribution owns field diagnostics. Cardinality overflow is separate. */
type Group =
	& GroupValues
	& (
		| { readonly kind: 'group' | 'overflow' }
		| { readonly kind: 'unattributed'; readonly issues: Map<string, IssueCount> }
	);
/** Each real window has ordinary groups and at most one of each reserved kind. */
interface WindowState {
	readonly groups: Map<string, Group>;
	overflow?: Group;
	unattributed?: Group;
}

/**
 * Own groups for one evaluation. Ordinary groups share a global limit. Each
 * window can also own overflow and unattributed reductions; missing window time
 * uses one separate group and does not consume a real window. All reductions
 * share the same retained-value budget, including their initial histogram state.
 */
export function grouping<Source extends SelectionSource, Measures extends MeasuresType>(
	definition: AggregationDefinition<Source, Measures>,
) {
	const windows = new Map<number | 'all', WindowState>();
	const measures = Object.entries(definition.measures);
	let ordinaryGroups = 0, retained = 0, overflowed = false;
	let unknownTime: Group | undefined;
	if (definition.window === undefined && definition.groupBy.length === 0) {
		admit(undefined, {}, JSON.stringify([]), false);
	}
	return { record, result };

	/** Preserve every eligible calculation even when a record lacks complete attribution. */
	function record(
		memberships: readonly (PeriodType | undefined)[],
		dimensions: Readonly<Record<string, unknown>>,
		contributions: ReadonlyMap<string, Contribution>,
		issues: readonly AttributionProblem[],
	): void {
		const identity = issues.length > 0
			? ''
			: JSON.stringify(definition.groupBy.map((name) => valueKey(dimensions[name], definition.selection)));
		for (const period of memberships) {
			const owner = admit(period, dimensions, identity, issues.length > 0);
			if (owner.kind === 'unattributed') {
				for (const issue of issues) {
					const key = JSON.stringify([issue.field, issue.role, issue.reason]);
					const previous = owner.issues.get(key);
					if (previous === undefined) owner.issues.set(key, { ...issue, records: 1 });
					else previous.records++;
				}
			}
			for (const [name, calculation] of Object.entries(owner.measures)) {
				calculation.received++;
				const contribution = contributions.get(name);
				if (contribution === undefined) {
					calculation.incomplete++;
					continue;
				}
				const previous = calculation.state.retainedValues;
				calculation.state.record(contribution.value, contribution.options);
				charge(calculation.state.retainedValues - previous);
			}
		}
	}
	/** Snapshot groups without exposing mutable reductions, dimensions or diagnostic counts. */
	function result(): Pick<AggregationResult<Measures>, 'groups' | 'grouping'> {
		const groups = Array.from(owners(), (owner): GroupResult<Measures> => {
			const values: Record<string, MeasureResult> = Object.create(null);
			for (const [name, calculation] of Object.entries(owner.measures)) {
				values[name] = Object.freeze({
					value: calculation.state.result(),
					received: calculation.received,
					included: calculation.state.count,
					incomplete: calculation.incomplete,
					accuracy: calculation.state.accuracy,
				});
			}
			const attribution = owner.kind === 'unattributed'
				? {
					kind: owner.kind,
					issues: Object.freeze([...owner.issues.values()].map((issue) => Object.freeze({ ...issue }))),
				}
				: { kind: owner.kind };
			return Object.freeze({
				...attribution,
				dimensions: Object.freeze(
					Object.fromEntries(
						Object.entries(owner.dimensions).map(([name, value]) => [name, copyValue(value, definition.selection)]),
					),
				),
				...(owner.period === undefined ? {} : { period: owner.period }),
				measures: Object.freeze(values) as GroupResult<Measures>['measures'],
			});
		});
		return {
			groups: Object.freeze(groups),
			grouping: Object.freeze({ overflowed, groups: ordinaryGroups }),
		};
	}
	/** Traverse reserved groups after ordinary ones without retaining another complete group array. */
	function* owners(): IterableIterator<Group> {
		for (const window of windows.values()) {
			yield* window.groups.values();
			if (window.overflow !== undefined) yield window.overflow;
			if (window.unattributed !== undefined) yield window.unattributed;
		}
		if (unknownTime !== undefined) yield unknownTime;
	}
	/** Admit attribution kinds separately so no authored value can name a reserved group. */
	function admit(
		period: PeriodType | undefined,
		dimensions: Readonly<Record<string, unknown>>,
		identity: string,
		unattributed: boolean,
	): Group {
		if (definition.window !== undefined && period === undefined) {
			return unknownTime ??= allocate('unattributed', undefined, {});
		}
		const key = period?.start ?? 'all';
		let window = windows.get(key);
		if (window === undefined) {
			if (windows.size >= definition.maximumWindows) throw new RangeError('Aggregation exceeded maximumWindows.');
			window = { groups: new Map() };
			windows.set(key, window);
		}
		if (unattributed) return window.unattributed ??= allocate('unattributed', period, {});
		const previous = window.groups.get(identity);
		if (previous !== undefined) return previous;
		if (ordinaryGroups >= definition.maximumGroups) {
			overflowed = true;
			return window.overflow ??= allocate('overflow', period, {});
		}
		const owner = allocate('group', period, dimensions);
		window.groups.set(identity, owner);
		ordinaryGroups++;
		return owner;
	}
	/** Every reserved group pays the same reduction costs as an ordinary group. */
	function allocate(
		kind: Group['kind'],
		period: PeriodType | undefined,
		dimensions: Readonly<Record<string, unknown>>,
	): Group {
		const calculations: Record<string, Calculation> = Object.create(null);
		for (const [name, measure] of measures) {
			const state = accumulate(measure, definition.selection);
			charge(state.retainedValues);
			calculations[name] = { state, received: 0, incomplete: 0 };
		}
		return {
			...(kind === 'unattributed' ? { kind, issues: new Map<string, IssueCount>() } : { kind }),
			dimensions,
			...(period === undefined ? {} : { period }),
			measures: calculations,
		};
	}
	/** The global limit rejects the whole report rather than returning truncated calculations. */
	function charge(count: number): void {
		retained += count;
		if (retained > definition.maximumRetainedValues) {
			throw new RangeError('Aggregation exceeded maximumRetainedValues.');
		}
	}
}
