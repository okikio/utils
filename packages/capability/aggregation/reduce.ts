/** Explicitly owned, bounded calculation state. Recording performs no I/O. @module */
import { copyValue, valueKey } from '@okikio/query/value';
import { prepare } from './measure.ts';
import type { MeasureType, NumericOptions } from './measure.ts';
import * as quantity from './quantity.ts';
import type { QuantityType, RationalType } from './quantity.ts';

/** Ordering and weighting supplied by the collector for one admitted value. */
export interface RecordOptions {
	/** Event time in milliseconds, required for last(). */
	readonly at?: number;
	/** Stable tie-breaker for equal event times, required for last(). */
	readonly key?: string;
	/** Nonnegative weight, required for weightedAverage(). */
	readonly weight?: unknown;
}
/** One category and its exact number of observations. */
export interface FrequencyType {
	/** One distinct typed value. */
	readonly value: unknown;
	/** Number of observations with this value. */
	readonly count: number;
}
/** Upper-inclusive bucket counts, followed by an unbounded final bucket. */
export interface HistogramType {
	/** Ordered upper bounds defining the buckets. */
	readonly boundaries: readonly number[];
	/** Counts in boundary order, followed by the overflow bucket. */
	readonly counts: readonly number[];
}
/** Results preserve exact quantities and exact fractions when applicable. */
export type CalculationType<Measure extends MeasureType = MeasureType> = Measure extends { kind: 'count' | 'distinct' }
	? number
	: Measure extends { kind: 'frequency' } ? readonly FrequencyType[]
	: Measure extends { kind: 'histogram' } ? HistogramType
	: Measure extends { kind: 'percentile' } ? number | null
	: Measure extends { kind: 'average' | 'weighted-average' } ? number | RationalType | null
	: Measure extends { kind: 'last' } ? unknown
	: number | bigint | string | null;
/** A selected value retains event ordering independently from ingestion order. */
export interface LatestValue {
	/** Event time in milliseconds. */
	readonly at: number;
	/** Stable order for observations with the same event time. */
	readonly key: string;
	/** Value selected by the event time and stable key. */
	readonly value: unknown;
}
/** Local state is owned by one accumulator and copied before another owner can inspect it. */
interface State {
	count: number;
	total?: QuantityType;
	weight?: QuantityType;
	selected?: QuantityType;
	latest?: LatestValue;
	categories: Map<string, FrequencyType>;
	samples: number[];
	buckets: number[];
}
/** State transfer between local owners. Its methods expose independent copies. */
export interface Accumulator<Measure extends MeasureType = MeasureType> {
	/** Immutable calculation contract. */
	readonly measure: Measure;
	/** Number of accepted contributions, including zero-weight observations. */
	readonly count: number;
	/** Category entries, retained samples and histogram buckets owned by this calculation. */
	readonly retainedValues: number;
	/** Finite-number arithmetic uses IEEE-754; integer, decimal and category counts remain exact. */
	readonly accuracy: 'exact' | 'floating-point';
	/** Admit one value atomically. Invalid values and exhausted budgets reject. */
	record(value: unknown, options?: RecordOptions): void;
	/** Merge another local state with the identical calculation contract, without changing its owner. */
	merge(source: Accumulator<Measure>): void;
	/** Copy intermediate state for inspection. Only an owned accumulator may be merged. */
	snapshot(): Readonly<{
		measure: MeasureType;
		count: number;
		total?: QuantityType;
		weight?: QuantityType;
		selected?: QuantityType;
		latest?: LatestValue;
		categories: readonly FrequencyType[];
		samples: readonly number[];
		buckets: readonly number[];
	}>;
	/** Finalize a copied result without discarding intermediate state. */
	result(): CalculationType<Measure>;
}

/** Create a local calculation owner. No timer, global registry or recipient is installed. */
export function accumulate<const Measure extends MeasureType>(
	input: Measure,
	options: import('@okikio/query/value').QueryValueLimits = {},
): Accumulator<Measure> {
	return new OwnedAccumulator(input, options);
}

/** Private fields admit only state created through validated local recording operations. */
class OwnedAccumulator<Measure extends MeasureType> implements Accumulator<Measure> {
	/** The implementation remains unreachable through snapshots or copied public methods. */
	readonly #implementation: Accumulator<Measure>;
	/** Construct one state through the same descriptor and value admission path as accumulate(). */
	constructor(input: Measure, options: import('@okikio/query/value').QueryValueLimits) {
		this.#implementation = create(input, options);
		Object.freeze(this);
	}
	/** Read the immutable calculation definition. */
	get measure(): Measure {
		return this.#implementation.measure;
	}
	/** Read accepted contributions. */
	get count(): number {
		return this.#implementation.count;
	}
	/** Read retained categories, samples and buckets. */
	get retainedValues(): number {
		return this.#implementation.retainedValues;
	}
	/** Preserve the implementation's arithmetic representation evidence. */
	get accuracy(): 'exact' | 'floating-point' {
		return this.#implementation.accuracy;
	}
	/** Validate one contribution before changing state. */
	record(value: unknown, options?: RecordOptions): void {
		this.#implementation.record(value, options);
	}
	/** Admit another exact local owner; a structural lookalike cannot supply unchecked state. */
	merge(source: Accumulator<Measure>): void {
		if (!(source instanceof OwnedAccumulator) || !(#implementation in source)) {
			throw new TypeError('merge() requires an accumulator created by accumulate().');
		}
		this.#implementation.merge(source.#implementation);
	}
	/** Return independent inspection data; it cannot be submitted as a merge owner. */
	snapshot(): ReturnType<Accumulator<Measure>['snapshot']> {
		return this.#implementation.snapshot();
	}
	/** Return a copied calculation result. */
	result(): CalculationType<Measure> {
		return this.#implementation.result();
	}
}

/** Keep arithmetic state in a closure that only the private owner can mutate or merge. */
function create<Measure extends MeasureType>(
	input: Measure,
	options: import('@okikio/query/value').QueryValueLimits,
): Accumulator<Measure> {
	const limits = Object.freeze({
		maximumValueLength: options.maximumValueLength ?? 4096,
		maximumValueDepth: options.maximumValueDepth ?? 8,
		maximumValueNodes: options.maximumValueNodes ?? 1024,
		maximumValueBytes: options.maximumValueBytes ?? 65536,
	});
	if (Object.values(limits).some((value) => !Number.isSafeInteger(value) || value < 1)) {
		throw new RangeError('Accumulator value limits require positive safe integers.');
	}
	const measure = prepare(input);
	const identity = valueKey(measure);
	let state: State = {
		count: 0,
		categories: new Map(),
		samples: [],
		buckets: measure.kind === 'histogram' ? Array.from({ length: measure.boundaries.length + 1 }, () => 0) : [],
	};
	const arithmetic: NumericOptions = 'format' in measure ? measure : {};
	let floating = false;

	/** Admit a contribution before changing counters, retained values or arithmetic. */
	function record(value: unknown, options: RecordOptions = {}): void {
		const count = checkedCount(state.count + 1);
		switch (measure.kind) {
			case 'count':
				state.count = count;
				return;
			case 'last': {
				if (
					!Number.isFinite(options.at) || typeof options.key !== 'string' || options.key.length === 0 ||
					options.key.length > 4096
				) {
					throw new TypeError('last() requires a finite event time and a bounded stable key.');
				}
				const candidate: LatestValue = { at: options.at!, key: options.key, value: copyValue(value, limits) };
				const latest = choose(state.latest, candidate, limits);
				state.latest = latest;
				state.count = count;
				return;
			}
			case 'distinct':
			case 'frequency': {
				const key = valueKey(value, limits);
				const previous = state.categories.get(key);
				if (previous === undefined && state.categories.size >= measure.maximumValues) {
					throw new RangeError('The calculation exceeded maximumValues.');
				}
				const entry = {
					value: previous?.value ?? copyValue(value, limits),
					count: checkedCount((previous?.count ?? 0) + 1),
				};
				state.categories.set(key, entry);
				state.count = count;
				return;
			}
			case 'histogram': {
				const sample = finiteSample(value);
				const index = measure.boundaries.findIndex((boundary) => sample <= boundary);
				const bucket = index < 0 ? measure.boundaries.length : index;
				const valueCount = checkedCount(state.buckets[bucket]! + 1);
				state.buckets[bucket] = valueCount;
				state.count = count;
				return;
			}
			case 'percentile': {
				const sample = finiteSample(value);
				if (state.samples.length >= measure.maximumValues) {
					throw new RangeError('The percentile exceeded maximumValues; no samples were discarded.');
				}
				state.samples.push(sample);
				state.count = count;
				return;
			}
			default: {
				const sample = quantity.read(value, arithmetic);
				if (measure.kind === 'min' || measure.kind === 'max') {
					const comparison = state.selected === undefined ? 0 : quantity.compare(sample, state.selected);
					const selected = state.selected === undefined || (measure.kind === 'min' ? comparison < 0 : comparison > 0)
						? sample
						: state.selected;
					state.selected = selected;
				} else {
					const weight = measure.kind === 'weighted-average'
						? quantity.weight(options.weight, sample, arithmetic)
						: undefined;
					const contribution = weight === undefined ? sample : quantity.multiply(sample, weight);
					const total = state.total === undefined ? contribution : quantity.add(state.total, contribution);
					const weights = weight === undefined
						? undefined
						: state.weight === undefined
						? weight
						: quantity.add(state.weight, weight);
					state.total = total;
					state.weight = weights;
				}
				floating ||= sample.kind === 'number' && measure.kind !== 'min' && measure.kind !== 'max';
				state.count = count;
			}
		}
	}

	/** Merge into a candidate so a bound or representation failure leaves the destination unchanged. */
	function merge(source: Accumulator<Measure>): void {
		if (source === owner) throw new TypeError('An accumulator cannot merge itself.');
		const other = source.snapshot();
		if (valueKey(prepare(other.measure)) !== identity) {
			throw new TypeError('Merged calculations must have identical definitions.');
		}
		const count = checkedCount(state.count + checkedCount(other.count));
		const candidate: State = {
			count,
			categories: new Map(state.categories),
			samples: [...state.samples],
			buckets: [...state.buckets],
			...(state.total === undefined ? {} : { total: state.total }),
			...(state.weight === undefined ? {} : { weight: state.weight }),
			...(state.selected === undefined ? {} : { selected: state.selected }),
			...(state.latest === undefined ? {} : { latest: state.latest }),
		};
		if (measure.kind === 'distinct' || measure.kind === 'frequency') {
			for (const entry of other.categories) {
				const key = valueKey(entry.value, limits);
				const previous = candidate.categories.get(key);
				if (previous === undefined && candidate.categories.size >= measure.maximumValues) {
					throw new RangeError('The merged calculation exceeded maximumValues.');
				}
				candidate.categories.set(key, {
					value: copyValue(entry.value, limits),
					count: checkedCount((previous?.count ?? 0) + checkedCount(entry.count)),
				});
			}
		} else if (measure.kind === 'percentile') {
			if (candidate.samples.length + other.samples.length > measure.maximumValues) {
				throw new RangeError('The merged percentile exceeded maximumValues.');
			}
			candidate.samples.push(...other.samples.map(finiteSample));
		} else if (measure.kind === 'histogram') {
			if (other.buckets.length !== candidate.buckets.length) {
				throw new TypeError('Histogram bucket state does not match its definition.');
			}
			candidate.buckets = candidate.buckets.map((value, index) =>
				checkedCount(value + checkedCount(other.buckets[index]!))
			);
		} else if (measure.kind === 'last' && other.latest !== undefined) {
			candidate.latest = choose(
				candidate.latest,
				{ ...other.latest, value: copyValue(other.latest.value, limits) },
				limits,
			);
		} else if ((measure.kind === 'min' || measure.kind === 'max') && other.selected !== undefined) {
			const sample = other.selected;
			const comparison = candidate.selected === undefined ? 0 : quantity.compare(sample, candidate.selected);
			if (candidate.selected === undefined || (measure.kind === 'min' ? comparison < 0 : comparison > 0)) {
				candidate.selected = { ...sample };
			}
		} else if (other.total !== undefined) {
			candidate.total = candidate.total === undefined ? { ...other.total } : quantity.add(candidate.total, other.total);
			if (other.weight !== undefined) {
				candidate.weight = candidate.weight === undefined
					? { ...other.weight }
					: quantity.add(candidate.weight, other.weight);
			}
		}
		state = candidate;
		floating ||= source.accuracy === 'floating-point';
	}

	/** Finalized values are independent copies; mutating a returned Date cannot alter retained state. */
	function result(): CalculationType {
		switch (measure.kind) {
			case 'count':
				return state.count;
			case 'distinct':
				return state.categories.size;
			case 'frequency':
				return Object.freeze(
					[...state.categories.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
						.map(([, entry]) => Object.freeze({ value: copyValue(entry.value, limits), count: entry.count })),
				);
			case 'histogram':
				return Object.freeze({ boundaries: measure.boundaries, counts: Object.freeze([...state.buckets]) });
			case 'percentile': {
				if (state.samples.length === 0) return null;
				const samples = [...state.samples].sort((a, b) => a - b);
				return samples[Math.max(0, Math.ceil(measure.probability * samples.length) - 1)]!;
			}
			case 'last':
				return state.latest === undefined ? null : copyValue(state.latest.value, limits);
			case 'min':
			case 'max':
				return state.selected === undefined ? null : quantity.value(state.selected);
			case 'sum':
				return state.total === undefined ? null : quantity.value(state.total);
			case 'average':
				return state.total === undefined
					? null
					: quantity.divide(state.total, quantity.count(state.count, state.total));
			case 'weighted-average':
				return state.total === undefined || state.weight === undefined
					? null
					: quantity.divide(state.total, state.weight);
		}
	}

	const owner: Accumulator<Measure> = Object.freeze({
		measure: measure as Measure,
		get count() {
			return state.count;
		},
		get retainedValues() {
			return state.categories.size + state.samples.length + state.buckets.length;
		},
		get accuracy() {
			return floating ? 'floating-point' as const : 'exact' as const;
		},
		record,
		merge,
		result: result as () => CalculationType<Measure>,
		snapshot() {
			return Object.freeze({
				measure,
				count: state.count,
				...(state.total === undefined ? {} : { total: Object.freeze({ ...state.total }) }),
				...(state.weight === undefined ? {} : { weight: Object.freeze({ ...state.weight }) }),
				...(state.selected === undefined ? {} : { selected: Object.freeze({ ...state.selected }) }),
				...(state.latest === undefined
					? {}
					: { latest: Object.freeze({ ...state.latest, value: copyValue(state.latest.value, limits) }) }),
				categories: Object.freeze(
					[...state.categories.values()].map((entry) =>
						Object.freeze({ value: copyValue(entry.value, limits), count: entry.count })
					),
				),
				samples: Object.freeze([...state.samples]),
				buckets: Object.freeze([...state.buckets]),
			});
		},
	});
	return owner;
}

/** Select a deterministic last event; one identity cannot silently describe two values. */
function choose(
	previous: LatestValue | undefined,
	candidate: LatestValue,
	limits: import('@okikio/query/value').QueryValueLimits,
): LatestValue {
	if (
		previous === undefined || candidate.at > previous.at ||
		(candidate.at === previous.at && candidate.key > previous.key)
	) return candidate;
	if (
		candidate.at === previous.at && candidate.key === previous.key &&
		valueKey(candidate.value, limits) !== valueKey(previous.value, limits)
	) {
		throw new TypeError('The same last-value event identity carries conflicting values.');
	}
	return previous;
}

/** Numeric distribution samples remain finite; numeric strings are not coerced. */
function finiteSample(value: unknown): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		throw new TypeError('A distribution requires finite number samples.');
	}
	return value;
}

/** Counts are exact safe integers; a merge cannot silently round them. */
function checkedCount(value: number): number {
	if (!Number.isSafeInteger(value) || value < 0) {
		throw new RangeError('An aggregation count exceeds the exact safe-integer range.');
	}
	return value;
}
