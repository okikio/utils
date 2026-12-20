import * as schema from '@okikio/schema';
import * as query from '@okikio/query';
import * as aggregation from '@okikio/capability/aggregation';

/** Type-only consumer witness: descriptors retain fields, named results and selection operands. */
const Selection = query.selection({
	fields: { bytes: query.field(schema.number()), browser: query.field(schema.string()) },
	filters: { browser: [query.eq] },
});
const Report = aggregation.define({
	id: 'download',
	selection: Selection,
	filter: Selection.condition('browser', 'eq', 'http'),
	groupBy: ['browser'],
	measures: {
		requests: aggregation.count(),
		bytes: aggregation.sum('bytes'),
		browsers: aggregation.frequency('browser'),
	},
});

/** Compile a public consumer without executing fixture work during runtime tests. */
async function consumer(): Promise<void> {
	const result = await aggregation.evaluate(Report, [{ bytes: 42, browser: 'http' }]);
	const count: number = result.groups[0]!.measures.requests.value;
	const categories: readonly aggregation.FrequencyType[] = result.groups[0]!.measures.browsers.value;
	void count;
	void categories;
	const group = result.groups[0]!;
	if (group.kind === 'unattributed') {
		const issues: readonly aggregation.AttributionIssue[] = group.issues;
		const records: number = group.issues[0]!.records;
		void issues;
		void records;
	} else {
		const kind: 'group' | 'overflow' = group.kind;
		void kind;
		// @ts-expect-error Ordinary and overflow groups do not claim attribution diagnostics.
		void group.issues;
	}
	const unattributed: number = result.coverage.unattributed;
	void unattributed;
	// @ts-expect-error Group kind replaces the unpublished overflow flag.
	void group.overflow;
	// @ts-expect-error Results have only the authored calculation names.
	void result.groups[0]!.measures.absent;
}
void consumer;

aggregation.define({
	id: 'invalid-field',
	selection: Selection,
	measures: {
		// @ts-expect-error Measures must name a declared logical field.
		total: aggregation.sum('missing'),
	},
});
aggregation.define({
	id: 'invalid-group',
	selection: Selection,
	// @ts-expect-error Grouping must name a declared field.
	groupBy: ['missing'],
	measures: { count: aggregation.count() },
});
aggregation.define({
	id: 'invalid-weight',
	selection: Selection,
	measures: {
		// @ts-expect-error Weights must name a declared field.
		average: aggregation.weightedAverage('bytes', { weight: 'missing' }),
	},
});
const count: number = aggregation.accumulate(aggregation.count()).result();
const histogram: aggregation.HistogramType = aggregation.accumulate(
	aggregation.histogram(undefined, { boundaries: [100] }),
).result();
void count;
void histogram;
