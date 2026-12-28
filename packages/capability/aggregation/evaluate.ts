/** One bounded scan over caller-supplied records, with independently visible eligibility. @module */
import { parse } from '@okikio/schema';
import { evaluate as select, get } from '@okikio/query/selection';
import type { QueryFieldResult, SelectionSource } from '@okikio/query/selection';
import { copyValue } from '@okikio/query/value';
import type { AggregationDefinition } from './definition.ts';
import { grouping } from './groups.ts';
import type { AttributionProblem, Contribution } from './groups.ts';
import type { MeasuresType, MeasureType } from './measure.ts';
import type { RecordOptions } from './reduce.ts';
import * as quantity from './quantity.ts';
import { periods } from './window.ts';
import type { AggregationResult, EvaluateOptions } from './types.ts';

/**
 * Evaluate all supplied records, without pagination, persistence or implicit
 * deduplication. Only true filter outcomes participate. Missing or invalid
 * fields remain visible in coverage; they never become zero or false. Missing
 * grouping or window time uses reserved unattributed groups while preserving
 * each eligible calculation. Raw observations remain with the caller.
 *
 * Numeric representation changes and exhausted resource budgets reject the
 * whole evaluation. The async iterator is closed on cancellation or failure.
 * Ordinary groups retain their first-seen order within each window. Reserved
 * groups follow ordinary groups; unavailable window time is reported last.
 * Preserved quantities do not claim attribution or customer ownership.
 */
export async function evaluate<
	Source extends import('@okikio/query/selection').SelectionSource,
	Measures extends MeasuresType,
>(
	definition: AggregationDefinition<Source, Measures>,
	input: Iterable<unknown> | AsyncIterable<unknown>,
	options: EvaluateOptions = {},
): Promise<AggregationResult<Measures>> {
	options.signal?.throwIfAborted();
	const checked = await parse(
		definition.selection,
		definition.filter === undefined ? {} : { filter: definition.filter },
	);
	options.signal?.throwIfAborted();
	const groups = grouping(definition);
	const coverage = { received: 0, filtered: 0, unknown: 0, included: 0, incomplete: 0, unattributed: 0 };
	const measures = Object.entries(definition.measures);
	const fields = new Set<string>(definition.groupBy);
	if (definition.time !== undefined) fields.add(definition.time);
	if (definition.key !== undefined) fields.add(definition.key);
	for (const [, measure] of measures) {
		if (measure.field !== undefined) fields.add(measure.field);
		if ('weight' in measure) fields.add(measure.weight);
	}
	for await (const inputRecord of input) {
		options.signal?.throwIfAborted();
		if (++coverage.received > definition.maximumRecords) throw new RangeError('Aggregation exceeded maximumRecords.');
		// Own all calculation inputs before any filter or field validator can await.
		const snapshots = new Map<string, QueryFieldResult>();
		for (const field of fields) {
			let found = get(definition.selection, inputRecord, field);
			if (found.status === 'present' && found.value !== undefined) {
				try {
					found = { status: 'present', value: copyValue(found.value, definition.selection) };
				} catch {
					found = { status: 'invalid' };
				}
			}
			snapshots.set(field, found);
		}
		const selected = await select(definition.selection, checked, inputRecord);
		options.signal?.throwIfAborted();
		if (selected === false) {
			coverage.filtered++;
			continue;
		}
		if (selected === 'unknown') {
			coverage.unknown++;
			continue;
		}
		const cells = new Map<string, Promise<QueryFieldResult>>();
		/** Validate each retained field once per record using its existing query schema. */
		const cell = (name: string): Promise<QueryFieldResult> => {
			let result = cells.get(name);
			if (result === undefined) {
				result = validate(definition.selection, snapshots.get(name)!, name);
				cells.set(name, result);
			}
			return result;
		};
		const dimensions: Record<string, unknown> = Object.create(null);
		const issues: AttributionProblem[] = [];
		for (const field of definition.groupBy) {
			const found = await cell(field);
			if (found.status !== 'present' || found.value === undefined) {
				issues.push(attributionIssue(field, 'group', found, snapshots.get(field)!));
				continue;
			}
			dimensions[field] = found.value;
		}
		const time = definition.time === undefined ? undefined : await cell(definition.time);
		const validTime = time?.status === 'present' && typeof time.value === 'number' && Number.isSafeInteger(time.value);
		const at = validTime ? time.value : undefined;
		const key = definition.key === undefined ? undefined : await cell(definition.key);
		const validKey = key?.status === 'present' && typeof key.value === 'string' && key.value.length > 0 &&
			key.value.length <= 4096;
		const order = validKey ? key.value : undefined;
		if (definition.window !== undefined && at === undefined) {
			issues.push(attributionIssue(definition.time!, 'time', time!, snapshots.get(definition.time!)!));
		}
		const missingWindow = definition.window === undefined || at === undefined;
		const memberships = missingWindow ? [undefined] : periods(definition.window, at);
		const contributions = new Map<string, Contribution>();
		let incomplete = issues.length > 0;
		for (const [name, measure] of measures) {
			const field = measure.field === undefined ? { status: 'present' as const, value: 1 } : await cell(measure.field);
			const weight = 'weight' in measure ? await cell(measure.weight) : undefined;
			const settings: RecordOptions = {
				...(at === undefined ? {} : { at }),
				...(order === undefined ? {} : { key: order }),
				...(weight?.status === 'present' ? { weight: weight.value } : {}),
			};
			if (field.status !== 'present' || field.value === undefined || !eligible(measure, field.value, settings)) {
				incomplete = true;
				continue;
			}
			contributions.set(name, { value: field.value, options: settings });
		}
		options.signal?.throwIfAborted();
		groups.record(memberships, dimensions, contributions, issues);
		if (incomplete) coverage.incomplete++;
		if (contributions.size > 0) coverage.included++;
		if (issues.length > 0) coverage.unattributed++;
	}
	return Object.freeze({
		id: definition.id,
		version: definition.version,
		...groups.result(),
		coverage: Object.freeze(coverage),
	});
}

/** Keep absent attribution separate from a value that fails its declared contract. */
function attributionIssue(
	field: string,
	role: AttributionProblem['role'],
	found: QueryFieldResult,
	source: QueryFieldResult,
): AttributionProblem {
	const missing = source.status === 'missing' || (source.status === 'present' && source.value === undefined) ||
		(found.status === 'present' && found.value === undefined);
	return { field, role, reason: missing ? 'missing' : 'invalid' };
}

/** Preserve presence and own-property access while reusing each field's output contract. */
async function validate(selection: SelectionSource, found: QueryFieldResult, field: string): Promise<QueryFieldResult> {
	if (found.status !== 'present') return found;
	const result = await selection.fields[field]!.schema['~standard'].validate(found.value);
	if (result.issues) return { status: 'invalid' };
	if (result.value === undefined) return { status: 'present', value: undefined };
	try {
		return { status: 'present', value: copyValue(result.value, selection) };
	} catch {
		return { status: 'invalid' };
	}
}

/** Eligibility does not convert absent values or catch accumulator budget failures. */
function eligible(measure: MeasureType, value: unknown, options: RecordOptions): boolean {
	if (measure.kind === 'count' || measure.kind === 'frequency' || measure.kind === 'distinct') return true;
	if (measure.kind === 'last') return options.at !== undefined && options.key !== undefined;
	if (measure.kind === 'histogram' || measure.kind === 'percentile') {
		return typeof value === 'number' && Number.isFinite(value);
	}
	try {
		const settings = 'format' in measure ? measure : {};
		const sample = quantity.read(value, settings);
		if (measure.kind === 'weighted-average') quantity.weight(options.weight, sample, settings);
		return true;
	} catch (error) {
		if (error instanceof TypeError || error instanceof RangeError) return false;
		throw error;
	}
}
