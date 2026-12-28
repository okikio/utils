/** Read only one of the bundled tutorial pages. The fixed documents need no network or database access. @module */
import { argv } from 'node:process';
import { readFile } from 'node:fs/promises';

if (import.meta.main) {
	const [, , page, id] = argv;
	if (!id || (page !== 'index' && page !== 'details')) throw new Error('Expected a local page and launch ID.');
	const html = await readFile(new URL('./' + page + '.html', import.meta.url), 'utf8');
	// The fixtures have one plain-text title each. Use an HTML parser for arbitrary documents.
	const title = html.match(/<title>([^<]+)<\/title>/u)?.[1];
	if (!title) throw new Error('Missing title on launch ' + id);
	console.log(title);
}
