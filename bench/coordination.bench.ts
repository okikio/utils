// @benchmark register-only
import { bench, do_not_optimize, group } from 'mitata';

import * as context from '@okikio/context';
import * as pool from '@okikio/pool';
import * as queue from '@okikio/scheduler/queue';
import { mapOrdered } from '@okikio/scheduler/concurrency';

const JOBS = 100;

/** Execute one bounded queue and pool lifecycle and return its counters. */
async function cycle(): Promise<
	Readonly<{ readonly completed: number; readonly leased: number; readonly waiting: number; readonly closed: number }>
> {
	const clock = new context.TestClock();
	await using owner = context.create({ id: 'coordination-bench', clock });
	let next = 0;
	let closed = 0;
	await using providers = await pool.create({
		ctx: owner,
		minimum: 4,
		maximum: 4,
		maximumWaiting: 32,
		create: () => ({ id: ++next }),
		close: () => {
			closed++;
		},
	});
	await using jobs = queue.memory<number, number>({ clock });
	const refs: queue.QueueReference[] = [];
	for (let index = 0; index < JOBS; index += 1) refs.push(await jobs.add(owner, index));
	const claims = await jobs.claim(owner, { limit: JOBS, owner: 'bench' });
	for await (
		const _completed of mapOrdered({
			items: claims,
			concurrency: 4,
			async map(claim) {
				await using lease = await providers.acquire(owner);
				await jobs.complete(owner, claim, claim.value + lease.value.id);
				return claim.itemId;
			},
		})
	) { /* Joining each completion keeps admission bounded before the next claim enters the pool. */ }

	const jobsStats = await jobs.stats();
	const poolStats = providers.stats();
	await providers[Symbol.asyncDispose]();
	return Object.freeze({
		closed,
		completed: jobsStats.completed,
		leased: poolStats.leased,
		waiting: poolStats.waiting,
	});
}

group('bounded coordination', () => {
	bench('100 queue jobs through a four-resource pool', async () => {
		do_not_optimize(await cycle());
	}).gc('once');
});
