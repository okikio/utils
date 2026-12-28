/** Measure SQL compilation scaling, excluding query schema validation and database execution. */
import { bench, do_not_optimize, group } from 'mitata';
import * as schema from '@okikio/schema';
import * as query from './mod.ts';
import { compile } from './postgres.ts';
import { run } from '@okikio/tools/bench/package';

const Search = query.define({
	fields: { id: query.field(schema.number(), { sortable: true }) },
	filters: { id: [query.eq] },
	maximumFilters: 100,
	pagination: query.offset(),
});

group('PostgreSQL compilation', () => {
	bench(
		'quoted SQL and bound values; no connection or query execution, $count checked equality leaves',
		async function* (state) {
			const count: number = state.get('count');
			const filters = Array.from({ length: count }, (_, index) => Search.condition('id', 'eq', index));
			const checked = await Search.create({ filter: query.all(filters[0]!, ...filters.slice(1)) });
			const mapping = { table: ['assets'], columns: { id: 'id' } } as const;
			yield () => do_not_optimize(compile(checked, mapping));
		},
	).args('count', [1, 20, 100]);
});

// Lexicographic expansion repeats equality prefixes. These scales expose its
// quadratic SQL growth while the fixed 32-key admission cap bounds that cost.
const boundaries = new Map(
	await Promise.all([1, 4, 16, 32].map(async (count) => {
		const fields = Object.fromEntries(Array.from({ length: count }, (_, index) => [
			`key${index}`,
			query.field(schema.nullable(schema.number()), { sortable: true }),
		]));
		const Search = query.define({
			fields,
			order: Object.keys(fields).map((field, index) =>
				(index % 2 ? query.desc : query.asc)(field, { tiebreaker: index === count - 1 })
			),
			maximumSorts: 32,
			pagination: query.cursor(),
		});
		const checked = await Search.create();
		const mapping = {
			table: ['assets'] as const,
			alias: 'p',
			columns: Object.fromEntries(Object.keys(fields).map((field) => [field, field])),
			continuation: {
				values: Array.from({ length: count }, (_, index) => {
					if (index === count - 1 || index % 3) return index;
					return null;
				}),
			},
		};
		const statement = compile(checked, mapping);
		return [`${count} ordered keys; ${statement.text.length} SQL characters`, { checked, mapping }] as const;
	})),
);

group('PostgreSQL forward keyset', () => {
	bench('trusted decoded boundary and bounded prefix expansion, $size', function* (state) {
		const { checked, mapping } = boundaries.get(state.get('size'))!;
		yield () => do_not_optimize(compile(checked, mapping));
	}).args('size', [...boundaries.keys()]);
});

group('PostgreSQL trusted to-one joins', () => {
	bench('quote relation graph and preserve base-row pagination, $count unique targets', async function* (state) {
		const count: number = state.get('count');

		const checked = await Search.create();
		const mapping = {
			table: ['assets'] as const,
			alias: 'p',
			columns: { id: 'id' },
			joins: Array.from({ length: count }, (_, index) => ({
				table: ['accounts'] as const,
				alias: `a${index}`,
				kind: 'left' as const,
				cardinality: 'one' as const,
				on: [{ left: { relation: 'p', column: `account${index}` }, right: { relation: `a${index}`, column: 'id' } }],
			})),
		};

		yield () => do_not_optimize(compile(checked, mapping));
	}).args('count', [1, 8, 16]);
});

await run();
