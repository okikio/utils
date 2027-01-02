/** Synchronous all-or-nothing leases versus the existing awaited FIFO admission path. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as capacity from './mod.ts';

const widths = [2, 8, 64];
const fixtures = new Map(widths.map((dimensions) => {
	const limits = Object.fromEntries(Array.from({ length: dimensions }, (_, i) => [`r${i}`, 2]));
	const request = Object.fromEntries(Object.keys(limits).map((key) => [key, 1]));
	const host = capacity.create(limits, { maximumPending: 0 });
	return [dimensions, { host, request }] as const;
}));

group('immediate capacity including release', () => {
	bench('tryAcquire, $dimensions dimensions', function* (state) {
		const { host, request } = fixtures.get(state.get('dimensions'))!;
		yield () => {
			const lease = capacity.tryAcquire(host, request)!;
			lease.release();
			do_not_optimize(lease);
		};
	}).args('dimensions', widths);
	bench('await acquire without contention, $dimensions dimensions', function* (state) {
		const { host, request } = fixtures.get(state.get('dimensions'))!;
		yield async () => {
			const lease = await capacity.acquire(host, request);
			lease.release();
			do_not_optimize(lease);
		};
	}).args('dimensions', widths);
});

await run();
