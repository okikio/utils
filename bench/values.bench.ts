/**
 * Import and transport hot paths: bounded value validation, conversion and lookup.
 */
import { bench, do_not_optimize, group } from 'mitata';
import * as codec from '@okikio/schema/codec';
import * as query from '@okikio/query';
import * as catalog from '@okikio/collection/catalog';
import * as record from '@okikio/collection/record';
import * as result from '@okikio/result';
import * as schema from '@okikio/schema';
import { run } from '#tools/bench/run.ts';
import { DateSchema } from '@okikio/schema/time';

const RowSchema = schema.object({ id: schema.string(), visits: schema.number({ integer: true, minimum: 0 }) });
const rows = Array.from({ length: 100 }, (_, index) => ({ id: `asset-${index}`, visits: index }));
const wire = '2026-01-01T00:00:00.000Z';
const Instant = DateSchema;
const definitions = Object.fromEntries(rows.map((row) => [row.id, Object.freeze({ id: row.id, kind: 'asset' })]));
const entries = catalog.create('bench.assets', definitions);
const Search = query.define({
	fields: { id: query.field(schema.string(), { sortable: true }), name: query.field(schema.string()) },
	filters: { name: [query.eq, query.in] },
	expressions: ['all', 'any', 'not'],
	order: [query.asc('id', { tiebreaker: true })],
	pagination: query.offset(),
});
const input = { filter: { name: { in: ['a,b', '', '雪'] } } };

/** Keep value validation, owned snapshots, result authority and transport conversion in one import cycle. */
async function importRows(): Promise<number> {
	let visits = 0;
	for (const row of rows) {
		const parsed = await schema.parse(RowSchema, row);
		const snapshot = record.snapshot(parsed);
		const value = result.unwrap(result.ok(snapshot));
		do_not_optimize(catalog.get(entries, row.id));
		visits += value.visits;
	}
	do_not_optimize(await codec.encode(Instant, await codec.decode(Instant, wire)));
	const selected = await Search.parse(input);
	await Search.parse(Search.encode(selected));
	return visits;
}
group('100 imported records: validate, snapshot, wrap, lookup and prepare transport', () => {
	bench('complete value import and query/timestamp round trip', async () => do_not_optimize(await importRows()));
});
await run();
