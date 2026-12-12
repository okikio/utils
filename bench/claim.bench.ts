// @benchmark runner=claim
/**
 * Measure one finite batch of PostgreSQL workflow claims. Several hosts call `take()` at the same time until the
 * prepared jobs run out. Admission, migration and host registration happen before the clock starts, and every
 * claimed job is checked afterward.
 *
 * Run it through `mise run bench:claim`, which records provenance and starts fresh processes.
 *
 * Arguments: `<source-root> <jobs> <hosts> <topology> <namespace> [batch]`. With `batch` above 1 each call takes up to
 * that many jobs through `takeBatch()`, when the selected checkout has it. `topology` is `flat` (no compute nodes),
 * `shared` (every host under one compute node that declares a capacity) or `split` (one capacity node per host).
 * @module
 */
import { strictEqual } from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import postgresjs from 'postgres';
import type { Sql } from 'postgres';

const [source, count, parallelism, topology, namespace, size = '1'] = process.argv.slice(2);
const jobs = Number(count), hosts = Number(parallelism), batch = Number(size);
if (
	!source || !/^utils-bench-claim-[0-9a-f-]{36}$/u.test(namespace ?? '') ||
	!['flat', 'shared', 'split'].includes(topology ?? '') ||
	!Number.isSafeInteger(jobs) || jobs < 1 || jobs > 10_000 ||
	!Number.isSafeInteger(hosts) || hosts < 1 || hosts > Math.min(jobs, 64) ||
	!Number.isSafeInteger(batch) || batch < 1 || batch > 64
) throw new TypeError('Claim workload requires source root, bounded jobs/hosts, a topology and an owned namespace.');
const databaseUrl = process.env.UTILS_TEST_DATABASE_URL;
if (!databaseUrl) {
	throw new TypeError('UTILS_TEST_DATABASE_URL must explicitly select a disposable PostgreSQL database.');
}

const report = {
	status: 'running' as 'running' | 'pass' | 'fail',
	namespace: namespace!,
	jobs,
	hosts,
	topology: topology as 'flat' | 'shared' | 'split',
	/** Jobs one call asked for; 1 means `take()`. */
	batch,
	/** Whether calls went through `takeBatch()`; false when the checkout has none. */
	batched: false,
	/** Batch calls that found a shared capacity check busy and retried. */
	busy: 0,
	runtime: { version: process.version, flags: process.execArgv },
	database: {} as Record<string, string>,
	wallMilliseconds: null as number | null,
	latencies: [] as { host: number; milliseconds: number; claimed: boolean }[],
	claimed: 0,
	cleanup: { namespaceRemoved: false, poolClosed: false },
	errors: [] as { phase: string; name: string; message: string }[],
};
/** Raw report contract consumed by the repository benchmark controller. */
export type ClaimBenchmarkReportType = typeof report;

let database: Sql | undefined;
let migrated = false;
let phase = 'load-source';
try {
	// Node resolves each selected module's bare imports from that checkout's own package links.
	const root = pathToFileURL(resolve(source) + sep);
	await import(new URL('packages/duration/polyfill.ts', root).href);
	await import(new URL('packages/dispose/polyfill.ts', root).href);
	const schema: typeof import('@okikio/schema') = await import(new URL('packages/schema/mod.ts', root).href);
	const activity: typeof import('@okikio/activity') = await import(new URL('packages/activity/mod.ts', root).href);
	const engine: typeof import('@okikio/activity/engine') = await import(
		new URL('packages/activity/engine.ts', root).href
	);
	const workflow: typeof import('@okikio/workflow') = await import(new URL('packages/workflow/mod.ts', root).href);
	const execution: typeof import('@okikio/workflow/execution') = await import(
		new URL('packages/workflow/execution.ts', root).href
	);
	const storage: typeof import('@okikio/storage/workflow/postgres') = await import(
		new URL('packages/storage/workflow/postgres/mod.ts', root).href
	);
	const Local = engine.define({ id: 'bench.claim' });
	const Work = activity.define({
		id: 'bench.claim.work',
		version: '1',
		input: schema.string(),
		result: schema.string(),
		placement: engine.require(Local),
	});
	const Policy = workflow.PolicySchema.parse({
		id: 'bench.claim',
		version: '1',
		limits: {
			inputBytes: 1024,
			resultBytes: 1024,
			historyBytes: 16384,
			pendingRoots: jobs,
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
	database = postgresjs(databaseUrl, {
		max: hosts + 2,
		connect_timeout: 5,
		connection: { statement_timeout: 30_000 },
		onnotice() {},
	});
	phase = 'database-settings';
	const settings = await database.unsafe(
		"select current_setting('server_version') as version,current_setting('fsync') as fsync,current_setting('synchronous_commit') as synchronous_commit",
	);
	for (const [key, value] of Object.entries(settings[0]!)) report.database[key] = String(value);
	phase = 'migrate';
	await storage.migrate({ database });
	migrated = true;
	const store = storage.open({ database, namespace: namespace!, notifications: false });
	const client = workflow.client({ store, policy: Policy });
	phase = 'prepare';
	for (let index = 0; index < jobs; index += 1) {
		await client.trigger(Work, String(index), { scope: 'bench', key: String(index) });
	}
	const definitions = [execution.identity(Work)];
	// Capacity equal to the job count never refuses a claim; it only makes the node's check run.
	const compute = (index: number) => {
		if (topology === 'flat') return undefined;
		const parent = topology === 'shared' ? 'node' : `node-${index}`;
		return {
			id: `process-${index}`,
			generation: 1,
			parent,
			ancestors: [{ id: parent, generation: 1, capacity: jobs }],
		};
	};
	const registered = [];
	for (let index = 0; index < hosts; index += 1) {
		const node = compute(index);
		registered.push(
			await store.register(
				`host-${index}`,
				definitions,
				Local.id,
				{ activations: 1, activities: jobs },
				300_000,
				node === undefined ? undefined : { compute: node },
			),
		);
	}
	phase = 'warm-connections';
	await Promise.all(Array.from({ length: hosts + 1 }, () => database!.unsafe('select 1')));
	phase = 'claim';
	const seen = new Set<string>();
	let empty = 0;
	const started = performance.now();
	// A failed host must not start cleanup while another host can still commit a claim.
	const results = await Promise.allSettled(registered.map(async (host, index) => {
		// A checkout without takeBatch() is measured one take() at a time.
		const batched = batch > 1 && typeof (store as { takeBatch?: unknown }).takeBatch === 'function';
		if (index === 0) report.batched = batched;
		while (true) {
			const before = performance.now();
			let taken: readonly { claim: { jobId: string } }[];
			try {
				taken = batched
					? await (store as unknown as {
						takeBatch(...args: unknown[]): Promise<readonly { claim: { jobId: string } }[]>;
					}).takeBatch(host, definitions, { limit: batch, wait: false })
					: [await store.take(host, definitions)].filter((job) => job !== undefined);
			} catch (error) {
				// Like a worker: a shared capacity check held by another batch means retry after a short pause.
				if ((error as { code?: string }).code !== 'capacity_busy') throw error;
				report.busy += 1;
				await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20));
				continue;
			}
			report.latencies.push({ host: index, milliseconds: performance.now() - before, claimed: taken.length > 0 });
			if (taken.length === 0) {
				empty += 1;
				return;
			}
			for (const job of taken) {
				if (seen.has(job.claim.jobId)) throw new Error('A job was claimed twice.');
				seen.add(job.claim.jobId);
			}
		}
	}));
	const elapsed = performance.now() - started;
	for (const result of results) if (result.status === 'rejected') throw result.reason;
	report.wallMilliseconds = elapsed;
	phase = 'verify';
	strictEqual(seen.size, jobs);
	strictEqual(empty, hosts);
	const [row] = await database.unsafe(
		"select count(*)::int as claimed from utils_workflow.jobs where namespace = $1 and state = 'claimed'",
		[namespace!],
	);
	strictEqual(row!.claimed, jobs);
	report.claimed = jobs;
	report.status = 'pass';
} catch (error) {
	fail(phase, error);
} finally {
	if (database) {
		if (migrated) {
			try {
				await removeSample(database, report.namespace);
				report.cleanup.namespaceRemoved = true;
			} catch (error) {
				fail('namespace-cleanup', error);
			}
		}
		try {
			await database.end({ timeout: 5 });
			report.cleanup.poolClosed = true;
		} catch (error) {
			fail('pool-close', error);
		}
	}
	process.stdout.write(JSON.stringify(report));
	process.exitCode = report.status === 'pass' ? 0 : 1;
}

/** Keep the original failure when cleanup also fails. */
function fail(phase: string, error: unknown): void {
	report.status = 'fail';
	report.errors.push({
		phase,
		name: error instanceof Error ? error.name : 'Error',
		message: error instanceof Error ? error.message : String(error),
	});
}

/**
 * Remove children before parents. A comparison base can predate capacity and fair scheduling.
 * Check every namespace table after deletion so a new table cannot silently retain benchmark data.
 */
async function removeSample(database: Sql, namespace: string): Promise<void> {
	await database.begin(async (tx) => {
		const tables = await tx<{ table_name: string }[]>`
			select table_name from information_schema.columns
			where table_schema = 'utils_workflow' and column_name = 'namespace'
		`;
		const names = new Set(tables.map((row) => row.table_name));
		if (!names.has('runs')) throw new Error('Cannot verify the workflow namespace.');
		for (
			const table of [
				'attempts',
				'receipts',
				'progress',
				'jobs',
				'instructions',
				'cleanups',
				'audit',
				'events',
				'run_events',
				'runs',
				'capacity',
				'hosts',
				'compute',
				'nodes',
				'scopes',
				'constraints',
				'dispatches',
				'changes',
			]
		) {
			if (names.has(table)) await tx`delete from utils_workflow.${tx(table)} where namespace = ${namespace}`;
		}
		for (const table of names) {
			const rows = await tx`select 1 from utils_workflow.${tx(table)} where namespace = ${namespace} limit 1`;
			strictEqual(rows.length, 0, `Sample rows remain in ${table}.`);
		}
	});
}
