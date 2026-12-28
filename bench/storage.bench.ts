// @benchmark optional
/** Live PostgreSQL diagnostics. UTILS_BENCH_DATABASE_URL must name an explicitly disposable database. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '#tools/bench/run.ts';
import postgres from 'postgres';
import * as state from '@okikio/storage/state/postgres';
import { SnapshotSchema } from '@okikio/context/state';
import * as workflow from '@okikio/storage/workflow/postgres';
const url = Deno.env.get('UTILS_BENCH_DATABASE_URL');
if (!url) {
	throw new TypeError('storage.bench.ts requires UTILS_BENCH_DATABASE_URL for a disposable PostgreSQL database.');
}
const database = postgres(url, { max: 12, onnotice() {} });
await using owners = new AsyncDisposableStack();
owners.defer(() => database.end({ timeout: 2 }));
await state.migrate({ database });
await workflow.migrate({ database });
const namespace = `storage-bench-${crypto.randomUUID()}`;
owners.defer(async () => {
	await database`delete from utils_state.snapshots where namespace=${namespace}`;
});
let serial = 0;
async function snapshot(bytes: number) {
	const configuration = { database, namespace, key: `value-${bytes}` };
	const store = state.open(configuration), peer = state.open(configuration);
	const text = 'x'.repeat(bytes);
	await store.save(SnapshotSchema.parse({ format: 1, contract: 'bench', version: `v${serial++}`, value: text }), {
		expectedVersion: undefined,
	});
	return { store, peer, text };
}

// Seed one key per size. Both writer counts compete over successive versions of that same key.
const snapshots = new Map([[1024, await snapshot(1024)], [1048576, await snapshot(1048576)]]);
group('PostgreSQL CAS competition including reopen read', () => {
	bench('$bytes bytes, $writers contenders', function* (parameters) {
		const { store, peer, text } = snapshots.get(parameters.get('bytes'))!;
		const writers: number = parameters.get('writers');
		yield async () => {
			const previous = (await store.load())!;
			const outcomes = await Promise.all(
				Array.from({ length: writers }, (_, index) =>
					(index % 2 ? peer : store).save(
						SnapshotSchema.parse({ format: 1, contract: 'bench', version: `v${serial++}`, value: text }),
						{ expectedVersion: previous.version },
					)),
			);
			do_not_optimize(outcomes.filter(Boolean).length);
		};
	}).args({ writers: [2, 8], bytes: [...snapshots.keys()] });
});
group('current PostgreSQL schema, borrowed pool', () => {
	bench(
		'read-only migration plan with host evidence',
		async () => do_not_optimize(await workflow.planMigrations({ database })),
	);
	bench(
		'native version query only, less evidence',
		async () => do_not_optimize(await database`select version from utils_workflow.version where id`),
	);
});
await run();
