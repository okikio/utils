// @benchmark optional
/**
 * Measure one SQL borrow competition, release of all winners and owner renewal.
 * Compare one/eight contenders with one/four permitted borrows on the same pool.
 * Migration, record creation and terminal cleanup are outside the timed callback.
 * Native resource execution, host startup and network topology are not measured.
 * @module
 */
import process from 'node:process';
import { bench, do_not_optimize, group } from 'mitata';
import postgresjs from 'postgres';
import * as session from '@okikio/capability/resource/session';
import * as postgres from '@okikio/storage/session/postgres';
import { run } from '#tools/bench/run.ts';

const url = process.env.UTILS_BENCH_DATABASE_URL;
if (!url) throw new Error('Set UTILS_BENCH_DATABASE_URL to an explicitly disposable PostgreSQL database.');
const database = postgresjs(url, { max: 12, onnotice() {} });

try {
	await postgres.migrate({ database });
	const references: session.ReferenceType[] = [];
	const registry = session.registry(postgres.open({ database, namespace: `session-bench-${crypto.randomUUID()}` }));
	try {
		const sessions = new Map<number, session.ReferenceType>();
		for (const maximumBorrows of [1, 4]) {
			const reference = {
				id: crypto.randomUUID(),
				resource: 'bench',
				owner: { id: 'bench', generation: 1 },
				incarnation: crypto.randomUUID(),
			};
			references.push(reference);
			await registry.create(reference, { leaseMs: 600000, idleMs: 600000, borrowMs: 60000, maximumBorrows });

			sessions.set(maximumBorrows, reference);
		}
		group('claim competition + release winners + renew owner', () => {
			bench('$contenders SQL contenders, session borrow limit $limit', function* (state) {
				const reference = sessions.get(state.get('limit'))!;
				const contenders: number = state.get('contenders');
				/** Every successful claim releases. The others are refused as busy. */
				yield async () => {
					const outcomes = await Promise.allSettled(
						Array.from({ length: contenders }, () => registry.borrow(reference)),
					);
					const claims = outcomes.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);

					// Do not release early winners while competitors are still arriving:
					// otherwise one slot could serve several contenders in this round.
					const released = await Promise.allSettled(claims.map((claim) => registry.release(claim)));
					const failed = released.filter((result) => result.status === 'rejected');
					if (failed.length) throw new AggregateError(failed.map((result) => result.reason), 'Claim release failed.');
					await registry.renew(reference);
					do_not_optimize(claims.length);
				};
			}).args({ contenders: [1, 8], limit: [...sessions.keys()] });
		});
		await run();
	} finally {
		for (const reference of references) {
			await registry.close(reference);
			await registry.remove(reference.id);
		}
	}
} finally {
	await database.end({ timeout: 2 });
}
