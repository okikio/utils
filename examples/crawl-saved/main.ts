/** Run one command against an application-owned database. Inspection never registers a worker. @module */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import postgresjs from 'postgres';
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
		if (command === 'prepare') {
			await postgres.migrate({ database });
			await database`create table if not exists crawl_pages(
				namespace text not null, run uuid not null, page text not null, title text not null,
				primary key(namespace,run,page))`;
			return { prepared: true };
		}
		await using store = postgres.open({ database, namespace, notifications: false });
		if (command === 'start') return await start(store, namespace, onPage);
		if (command !== 'inspect') throw new Error('Choose prepare, start or inspect.');
		const view = postgres.inspector({ database, namespace });
		const pages = await database`select run,page,title from crawl_pages where namespace=${namespace}
			order by run,page limit 20`;
		const pending = await view.queue({ scope: 'tutorial' });
		const launches = await store.allocations();
		const capacity = await view.capacity();
		return { pages, pending: pending.items, launches, capacity: capacity.items };
	} finally {
		await database.end({ timeout: 3 });
	}
}

if (import.meta.main) {
	const url = process.env.DATABASE_URL;
	if (!url) throw new Error('Set DATABASE_URL to a disposable PostgreSQL database.');
	console.log(JSON.stringify(await run(process.argv[2] ?? '', url, process.env.CRAWL_NAMESPACE ?? 'crawl-example')));
}
