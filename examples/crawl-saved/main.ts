/** Run one command against an application-owned database. Inspection never registers a worker. @module */
import { argv, env } from 'node:process';
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import postgresjs from 'postgres';
import * as sql from '@okikio/sql/postgres';
import { executor } from '@okikio/sql/postgres/postgresjs';
import { pages as pageTable } from './pages.ts';
import * as postgres from '@okikio/storage/workflow/postgres';
import { start } from './worker.ts';

/** Prepare a disposable database, run the saved crawl or observe the last committed page. */
export async function run(
	command: string,
	url: string,
	namespace: string,
	onPage: (page: string) => void = (page) => console.log(JSON.stringify({ saved: page })),
) {
	const database = postgresjs(url, { max: 6, onnotice() {} });
	try {
		const table = await pageTable(database);
		if (command === 'prepare') {
			await postgres.migrate({ database });
			await sql.execute(executor(database), sql.createTable(table));
			return { prepared: true };
		}
		await using store = postgres.open({ database, namespace, notifications: false });
		if (command === 'start') return await start(store, table, onPage);
		if (command !== 'inspect') throw new Error('Choose prepare, start or inspect.');
		const view = postgres.inspector({ database, namespace });
		const { run, page, title } = table.c;
		const pages = await sql.rows(
			executor(database),
			sql.select({ run, page, title }).from(table)
				.where(table.c.namespace.eq(namespace)).orderBy(run, page).limit(20),
		);
		const pending = await view.queue({ scope: 'tutorial' });
		const launches = await store.allocations();
		const capacity = await view.capacity();
		return { pages, pending: pending.items, launches, capacity: capacity.items };
	} finally {
		await database.end({ timeout: 3 });
	}
}

if (import.meta.main) {
	const url = env.DATABASE_URL;
	if (!url) throw new Error('Set DATABASE_URL to a disposable PostgreSQL database.');
	console.log(JSON.stringify(await run(argv[2] ?? '', url, env.CRAWL_NAMESPACE ?? 'crawl-example')));
}
