// @benchmark optional
/**
 * Measure SQL acceptance, claiming, acknowledgement and retention for sixteen messages.
 * Compare claim batches of one and sixteen with the same payload and total work.
 * Pool construction and migration are outside timing; each sample removes its rows.
 * This excludes sink execution, transport, process recovery and memory test.
 * @module
 */
import '@okikio/dispose/polyfill';
import process from 'node:process';
import { bench, do_not_optimize, group } from 'mitata';
import postgres from 'postgres';
import * as outbox from '@okikio/storage/outbox/postgres';
import { run } from '#tools/bench/run.ts';

const url = process.env.UTILS_BENCH_DATABASE_URL;
if (!url) throw new Error('Set UTILS_BENCH_DATABASE_URL to an explicitly disposable PostgreSQL database.');
const database = postgres(url, { max: 4, onnotice() {} });
/** Dispose SQL fixture rows before the pool, preserving operation and cleanup failures. */
await using owners = new AsyncDisposableStack();
owners.defer(() => database.end({ timeout: 2 }));
/** Reuse the same finite JSON payload: allocation and corpus creation are not the SQL question. */
const messages = Array.from({ length: 16 }, (_, index) => ({
	id: 'bench.saved.v1',
	key: String(index),
	value: { index, text: 'x'.repeat(4096) },
}));

await outbox.migrate({ database });
group('sixteen 4 KiB SQL messages', () => {
	bench('accept + claim + acknowledge + prune, claim batch $limit', function* (state) {
		const limit: number = state.get('limit');
		const namespace = `outbox-bench-${crypto.randomUUID()}`;
		// Register each namespace separately so one failed cleanup cannot skip the
		// other namespaces or the pool. Async disposal retains both failures.
		owners.defer(async () => {
			await database.begin(async (transaction) => {
				await transaction`delete from utils_outbox.messages where namespace=${namespace}`;
				await transaction`delete from utils_outbox.policies where namespace=${namespace}`;
			});
		});
		const box = outbox.open({ database, namespace, maximum: 16 });
		/** Include the complete stored lifetime; retention cannot accumulate between samples. */
		yield async () => {
			await database.begin(async (transaction) => {
				for (const message of messages) await box.append(transaction, message);
			});
			let completed = 0;
			while (completed < messages.length) {
				const claims = await box.claim({ limit });
				for (const claim of claims) await box.complete(claim);
				completed += claims.length;
			}
			// Every row is terminal. A future cutoff removes this sample's dedupe
			// history so the next sample may reuse its fixed occurrence keys.
			await box.prune(Number.MAX_SAFE_INTEGER, messages.length);
			do_not_optimize(completed);
		};
	}).args('limit', [1, 16]);
});

/** Compare operator inspection and an audited recovery cycle, with fixed retained history. */
{
	const namespace = `outbox-recovery-bench-${crypto.randomUUID()}`;
	owners.defer(async () => {
		await database.begin(async (transaction) => {
			await transaction`delete from utils_outbox.messages where namespace=${namespace}`;
			await transaction`delete from utils_outbox.policies where namespace=${namespace}`;
		});
	});
	const box = outbox.open({ database, namespace, maximumAttempts: 1 });
	await database.begin(async (transaction) => {
		for (const message of messages) await box.append(transaction, message);
	});
	for (const claim of await box.claim({ limit: 16 })) {
		await box.retry(claim, { delayMs: 0, reason: 'fixture_sink_unavailable' });
	}
	/** Keep setup and retained history fixed so listing measures one bounded metadata query. */
	const inspect = async (): Promise<number> => {
		const page = await box.list({ state: 'failed', limit: 16 });
		do_not_optimize(page);
		return page.entries.length;
	};
	/** Measure the full explicit repair cycle; audit insertion and pruning are intentionally included. */
	const recover = async (): Promise<number> => {
		const failed = (await box.list({ state: 'failed', limit: 1 })).entries[0]!;
		await box.redrive({
			id: failed.id,
			key: failed.key,
			attempt: failed.attempt,
			actor: 'benchmark',
			reason: 'Fixture sink reconciled.',
		});
		const claim = (await box.claim())[0]!;
		await box.retry(claim, { delayMs: 0, reason: 'fixture_sink_unavailable' });
		// This benchmark measures a repeatable operator cycle, not retained audit
		// growth. Delete this fixture's audit after each cycle so samples stay bounded.
		await database`delete from utils_outbox.repairs where namespace=${namespace}`;
		do_not_optimize(claim.attempt);
		return claim.attempt;
	};
	group('operator recovery over sixteen retained SQL messages', () => {
		bench('list sixteen failed metadata records', inspect);
		bench('inspect + audited redrive + claim + fail + audit cleanup', recover);
	});
}
await run();
