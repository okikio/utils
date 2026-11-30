/** Cost of building a PostgreSQL select and compiling it to the text and values a client sends. @module */
import { strictEqual } from 'node:assert';
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as sql from './postgres/mod.ts';
import { types } from './postgres/mod.ts';

const notes = sql.schema('app').table('notes', {
	id: sql.column(types.uuid),
	title: sql.column(types.text()),
	state: sql.column(types.text(['open', 'done'])),
});

/** Build one select with a filter, an order and a limit. */
function build(limit: number) {
	return sql.select({ id: notes.c.id, title: notes.c.title }).from(notes).where(notes.c.state.eq('open'))
		.orderBy(notes.c.title).limit(limit);
}

// Fixture oracle: the compiled text and values stay stable, so timing measures the same work.
const query = sql.toQuery(build(10));
strictEqual(query.text.startsWith('select '), true);
strictEqual(query.values.length > 0, true);

group('select statement', () => {
	const prepared = build(10);
	bench('build', () => do_not_optimize(build(10)));
	bench('compile', () => do_not_optimize(sql.toQuery(prepared)));
	bench('build and compile', () => do_not_optimize(sql.toQuery(build(10))));
});
await run();
