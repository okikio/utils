/** Warm reuse excludes construction; burst and rotation retain their explicit admission and cleanup costs. @module */
import '@okikio/dispose/polyfill';
import { run } from '@okikio/tools/bench/package';
import { bench, do_not_optimize, group } from 'mitata';

import * as context from '@okikio/context';
import * as pool from '@okikio/pool';

const OPERATIONS = 100;
await using ctx = context.create({ id: 'pool-benchmark', clock: new context.TestClock() });
await using values = await pool.create({
	ctx,
	minimum: 8,
	maximum: 8,
	maximumWaiting: 32,
	create: () => ({ ready: true }),
	close: () => {},
});
const direct = {};

/** Borrow and return one value many times. */
async function cycle(): Promise<pool.Stats> {
	for (let index = 0; index < OPERATIONS; index += 1) {
		await using lease = await values.acquire(ctx);
		do_not_optimize(lease.value);
	}
	return values.stats();
}

group('pool warm reuse', () => {
	bench('pool.acquire/release: 100 operations, maximum 8', async () => {
		do_not_optimize(await cycle());
	});
});

group('value-read primitive cost reference', () => {
	bench('direct reusable value read: 100 operations', () => {
		for (let index = 0; index < OPERATIONS; index += 1) do_not_optimize(direct);
	});
});

/** Saturate eight leases, meet the admission limit, then join every accepted borrower. */
async function burst(): Promise<number> {
	await using held = new AsyncDisposableStack();
	for (let index = 0; index < 8; index++) held.use(await values.acquire(ctx));
	const pending = Array.from({ length: 32 }, () => values.acquire(ctx));
	// Attach consumers before checking overload. Failure must still release the
	// held resources and join every borrower accepted into the waiting queue.
	const returned = Promise.all(pending.map(async (lease) => {
		await using _lease = await lease;
	}));
	let rejected = 0;
	try {
		for (let index = 0; index < 32; index++) {
			try {
				await values.acquire(ctx);
			} catch (error) {
				if (!(error instanceof pool.PoolWaitLimitError)) throw error;
				rejected++;
			}
		}
	} finally {
		await held.disposeAsync();
		await returned;
	}
	return rejected;
}
group('pool bounded burst: 8 leased, 32 waiting, 32 rejected', () => {
	bench('admit, reject and join burst', async () => {
		do_not_optimize(await burst());
	});
});

/** A fresh pool cycle includes reset, retirement and shutdown. */
async function rotate(manual: boolean): Promise<number> {
	let created = 0;
	let reset = 0;
	await using rotating = await pool.create({
		ctx,
		maximum: 8,
		maximumWaiting: 32,
		maximumUses: 10,
		create: () => ({ id: ++created }),
		reset: manual ? undefined : () => {
			reset++;
		},
		close: () => {},
	});
	for (let index = 0; index < 100; index++) {
		await using _lease = await rotating.acquire(ctx);
		if (manual && index % 10 !== 9) reset++;
	}
	await rotating[Symbol.asyncDispose]();
	return reset;
}
group('pool 100 leases, retire every 10 uses', () => {
	bench('owned reset and rotation', async () => do_not_optimize(await rotate(false)));
	bench('caller reset and owned rotation', async () => do_not_optimize(await rotate(true)));
});
/** Hold the workload fixed at 100 exact-value selections; construction, 8 values and all retirement/close work are timed. */
async function selected(): Promise<void> {
	let created = 0;
	const identities: { id: number }[] = [];
	await using selected = await pool.create({
		ctx,
		minimum: 8,
		maximum: 8,
		maximumWaiting: 0,
		create() {
			const value = { id: ++created };
			identities.push(value);
			return value;
		},
		close() {},
	});
	for (let index = 0; index < 100; index++) {
		const target = identities[index % 8]!;
		await using lease = await selected.select(ctx, target);
		do_not_optimize(lease.value);
	}
	await Promise.all(identities.map((value) => selected.retire(value)));
}
group('pool 100 exact selections, 8 values, complete owned lifetime', () => {
	bench('select, release and retire all values', selected);
});
await run();
