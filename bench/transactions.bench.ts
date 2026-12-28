// @benchmark optional
/** Compare duplicate submission and transaction replay on a disposable PostgreSQL database. @module */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { env } from 'node:process';
import { bench, do_not_optimize, group } from 'mitata';
import postgres from 'postgres';
import * as schema from '@okikio/schema';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as workflow from '@okikio/workflow';
import * as storage from '@okikio/storage/workflow/postgres';
import { prepared } from './fixtures/sql-text.ts';
import { run } from '#tools/bench/run.ts';

const url = env.UTILS_BENCH_DATABASE_URL;
if (!url) throw new Error('Use a disposable UTILS_BENCH_DATABASE_URL.');
const database = postgres(url, { max: 1, onnotice() {} });
await using owners = new AsyncDisposableStack();
owners.defer(() => database.end({ timeout: 2 }));
const Local = engine.define({ id: 'bench.transaction' });
const Work = activity.define({
	id: 'bench.transaction.work',
	version: '1',
	input: schema.string(),
	result: schema.string(),
	placement: engine.require(Local),
});
const Policy = workflow.PolicySchema.parse({
	id: 'bench.transaction',
	version: '1',
	limits: {
		inputBytes: 1024,
		resultBytes: 1024,
		historyBytes: 16384,
		pendingRoots: 10,
		reservedSuccessors: 0,
		pendingChildren: 0,
		pendingFinalizers: 0,
	},
	claims: { leaseMs: 300_000, renewEveryMs: 10_000, recoverEveryMs: 1000 },
	activities: [{
		definition: Work,
		maxAttempts: 1,
		deadlineMs: 300_000,
		retry: 'never',
		delay: { initialMs: 50, maximumMs: 500 },
		recovery: 'retry',
		requires: [],
	}],
	workflows: [],
	successors: [],
	finalizers: [],
	retention: { dedupeMs: 60_000, resultsMs: 60_000, auditMs: 60_000 },
});
await storage.migrate({ database });
await database`create temporary table notes (
	id serial primary key, account text, request_key text, title text, unique(account, request_key)
)`;
await using store = storage.open({ database, namespace: crypto.randomUUID(), notifications: false });
const jobs = store.jobs(Policy);
const options = { scope: 'account', key: 'note' };
const request = { ...options, input: 'Summer trip' };
/** This SQL runs at setup. Only the committed result is read on a retry. */
const save = () =>
	jobs.transaction(request, async ({ tx, input, submit }) => {
		const [note] = await tx.unsafe(prepared, [options.scope, options.key, input]);
		const id = String(note!.id);
		return { id, job: await submit(Work, id) };
	});
const saved = await save();
group('repeat a committed request', () => {
	bench('job only', async () => do_not_optimize(await jobs.submit(Work, saved.id, options)));
	bench('job and saved answer', async () => do_not_optimize(await save()));
});
await run();
