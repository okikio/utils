// @benchmark optional
/** Compare construction and reuse of the same parameterized text without database I/O. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { command, prepared } from './fixtures/sql-text.ts';
import { run } from '#tools/bench/run.ts';

group('parameterized SQL text', () => {
	bench('literal', () =>
		do_not_optimize(`insert into notes (account, request_key, title)
values ($1, $2, $3)
on conflict (account, request_key) do nothing
returning id`));
	bench('Undent each call', () => do_not_optimize(command()));
	bench('Undent once', () => do_not_optimize(prepared));
});
await run();
