/** Crash after a committed page but before the activity returns a result to the workflow. @module */
import process from 'node:process';
import { run } from '../../../examples/crawl-saved/main.ts';

if (import.meta.main) {
	const url = process.env.DATABASE_URL;
	const namespace = process.env.CRAWL_NAMESPACE;
	if (!url || !namespace) throw new Error('Expected an isolated crawl database and namespace.');
	await run('start', url, namespace, (page) => {
		if (page === 'index') process.kill(process.pid, 'SIGKILL');
	});
	throw new Error('The first page was never committed.');
}
