/** Measure a finite workload in a fresh Node process. Inspect returned titles separately. @module */
import { argv, cpuUsage, env, memoryUsage } from 'node:process';
import { counts, site } from './site.ts';
import { dbos } from './dbos.ts';
import { utils } from './utils.ts';

const [adapter, mode] = argv.slice(2);
const url = env.UTILS_TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) {
	throw new Error('Use a disposable UTILS_TEST_DATABASE_URL ending in _test.');
}
if (mode !== 'chain' && mode !== 'crawl') throw new Error('Choose chain or crawl.');
if (adapter !== 'live' && adapter !== 'cold' && adapter !== 'dbos') throw new Error('Choose live, cold or dbos.');
await using server = await site();
await using resources = new AsyncDisposableStack();
const resume = adapter === 'live' ? 'auto' : 'replay';
const run = adapter === 'dbos'
	? await dbos(url, server.origin, resources)
	: await utils(url, server.origin, resume, resources);
for (const phase of ['first', 'repeat']) {
	const before = counts();
	const cpu = cpuUsage();
	const start = performance.now();
	const titles = await run(mode);
	const ms = performance.now() - start;
	const used = cpuUsage(cpu);
	const after = counts();
	console.log(
		JSON.stringify({
			adapter,
			mode,
			phase,
			starts: after.starts - before.starts,
			calls: after.calls - before.calls,
			ms,
			cpuMs: (used.user + used.system) / 1000,
			rss: memoryUsage.rss(),
			titles,
		}),
	);
}
