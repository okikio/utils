/**
 * Sample the running worker and its loopback client after pool and module startup.
 * Run separately from the DBOS comparison. Inspector samples perturb timings and
 * omit PostgreSQL and CPU spent on other threads.
 * @module
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector/promises';
import { argv, env } from 'node:process';
import { beginSample, site } from './site.ts';
import { utils } from './utils.ts';

const mode = argv[2];
if (mode !== 'local' && mode !== 'live') {
	throw new Error('Choose local steps or live activity replay with local or live.');
}
const url = env.UTILS_TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) {
	throw new Error('Use a disposable UTILS_TEST_DATABASE_URL ending in _test.');
}

// A job with independently leased activities takes more turns. Collect a similar
// length of profile in both modes, then compare each mode with its own parent.
const jobs = mode === 'local' ? 48 : 6;
await using server = await site();
await using resources = new AsyncDisposableStack();
const run = await utils(url, server.origin, mode, resources);
for (let i = 0; i < 4; i++) {
	beginSample();
	await run('crawl');
}

const session = new Session();
session.connect();
try {
	await session.post('Profiler.enable');
	await session.post('Profiler.setSamplingInterval', { interval: 100 });
	await session.post('Profiler.start');
	for (let i = 0; i < jobs; i++) {
		beginSample();
		await run('crawl');
	}
	const { profile } = await session.post('Profiler.stop');
	await mkdir('.tmp/artifacts', { recursive: true });
	const file = '.tmp/artifacts/' + mode + '-' + crypto.randomUUID() + '.cpuprofile';
	await writeFile(file, JSON.stringify(profile));
	console.log('Sampled', jobs, 'crawls in', file);
} finally {
	session.disconnect();
}
