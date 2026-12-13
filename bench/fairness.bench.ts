// @benchmark runner=fairness
/**
 * Measure the fair claim of the PostgreSQL workflow store against the load scenarios of the scheduling plan. Each
 * scenario uses its own namespace, prepares its jobs before the clock starts, and prints one JSON report.
 *
 * ```text
 * many      N leaves with one job each, one host                            single claim p50 and p99 (gate 5 / 25 ms)
 * hot       one tenant, 32 hosts claim batches of 16 at once               claims per second and p99 per call
 * light     a heavy tenant queued first, then a light one                  claims before the light tenant's last start
 * weights   siblings with weights 1, 2 and 4                               share of each (gate: within 5%)
 * tree      10 tenants × 5 departments × 4 teams, all backlogged           Jain's index per level (gate: 0.95 or more)
 * ```
 *
 * Run it with `mise run bench:fairness -- [scenario ...]` and `UTILS_TEST_DATABASE_URL` set to a disposable database.
 * These are local measurements of one machine, not a published result.
 * @module
 */
import postgresjs from 'postgres';
import * as schema from '@okikio/schema';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as workflow from '@okikio/workflow';
import { encode, ExecutionError, fingerprint, identity } from '@okikio/workflow/execution';
import * as storage from '@okikio/storage/workflow/postgres';

const url = process.env.UTILS_TEST_DATABASE_URL;
if (!url) throw new TypeError('UTILS_TEST_DATABASE_URL must select a disposable PostgreSQL database.');
const selected = process.argv.slice(2);
const all = ['many', 'hot', 'light', 'weights', 'tree'];
const run = selected.length === 0 ? all : selected;
for (const name of run) {
	if (!all.includes(name)) throw new TypeError(`Unknown fairness scenario: ${name}. Choose ${all.join(', ')}.`);
}

const Local = engine.define({ id: 'bench.fair' });
const Work = activity.define({
	id: 'bench.fair.work',
	version: '1',
	input: schema.number(),
	result: schema.number(),
	placement: engine.require(Local),
});
const policy = workflow.PolicySchema.parse({
	id: 'bench.fair',
	version: '1',
	limits: {
		inputBytes: 1024,
		resultBytes: 1024,
		historyBytes: 16384,
		pendingRoots: 100_000,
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
const definitions = [identity(Work)];
const done = { type: 'success' as const, value: encode(1, 1024) };
const database = postgresjs(url, { max: 40, onnotice() {} });

/** Percentile of sorted values. */
function percentile(sorted: readonly number[], p: number): number {
	return sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}

/** Jain's fairness index of values: 1 when equal, 1/n when one takes all. */
function jain(values: readonly number[]): number {
	const sum = values.reduce((a, b) => a + b, 0);
	const squares = values.reduce((a, b) => a + b * b, 0);
	return squares === 0 ? 1 : sum * sum / (values.length * squares);
}

/** Delete the rows a root activity writes, with each dependent row before its parent. */
async function clean(namespace: string): Promise<void> {
	for (
		const table of [
			'attempts',
			'progress',
			'jobs',
			'instructions',
			'events',
			'run_events',
			'runs',
			'hosts',
			'compute',
			'capacity',
			'nodes',
			'scopes',
		]
	) {
		await database.unsafe(`delete from utils_workflow.${table} where namespace = $1`, [namespace]);
	}
}

/** Prepare an independent workload on the same database connection pool. */
async function fresh() {
	const namespace = `bench-fair-${crypto.randomUUID()}`;
	const store = storage.open({ database, namespace, notifications: false, fairness: { every: 0 } });
	const client = workflow.client({ store, policy });
	let key = 0;
	const admit = async (scope: string, count: number) => {
		for (let index = 0; index < count; index++) await client.trigger(Work, index, { scope, key: String(key++) });
	};
	// Match the registration that serve() uses, including the policy predicate on ready jobs.
	const policyHashes = [await fingerprint(policy)];
	const host = (id: string) =>
		store.register(id, definitions, Local.id, { activations: 1, activities: 64 }, 300_000, { policyHashes });
	const cleanup = async () => {
		await store[Symbol.asyncDispose]();
		await clean(namespace);
	};
	return { namespace, store, admit, host, [Symbol.asyncDispose]: cleanup };
}

/** Claim batches of `limit` on one host until none is left; settle each batch. Returns per-call times and scopes. */
async function drain(store: storage.Store, host: workflow.HostType, limit: number, settle = true) {
	const times: number[] = [];
	const scopes: string[] = [];
	for (;;) {
		const start = performance.now();
		const batch = await store.takeBatch(host, definitions, { limit });
		times.push(performance.now() - start);
		if (batch.length === 0) break;
		scopes.push(...batch.map((job) => job.ref.scope));
		if (settle) await Promise.all(batch.map((job) => store.complete(job, done, 'permanent')));
	}
	return { times: times.sort((a, b) => a - b), scopes };
}

try {
	await storage.migrate({ database });
	const failures: string[] = [];
	const report: Record<string, unknown> = {
		failures,
		database: (await database`select current_setting('server_version') as version`)[0],
		runtime: process.version,
	};

	if (run.includes('many')) {
		const gate = { p50: 5, p99: 25 };
		const results = [];
		for (const leaves of [100, 1000, 3000]) {
			await using f = await fresh();
			for (let index = 0; index < leaves; index++) await f.admit(`t${index % 50}/d${index}`, 1);
			// The ready-leaves read alone, which grows with the number of leaves (plan F9 replaces it with stored counters).
			const reads: number[] = [];
			for (let index = 0; index < 20; index++) {
				const begin = performance.now();
				await database`select leaf, min(available), count(*) from utils_workflow.jobs
				where namespace = ${f.namespace} and state = 'ready' and available <= clock_timestamp() group by leaf`;
				reads.push(performance.now() - begin);
			}
			reads.sort((a, b) => a - b);
			const host = await f.host('h');
			const single: number[] = [];
			for (let index = 0; index < 50; index++) {
				const begin = performance.now();
				const [job] = await f.store.takeBatch(host, definitions, { limit: 1 });
				single.push(performance.now() - begin);
				if (!job) throw new Error('Expected a ready job in the single-claim sample.');
				await f.store.complete(job, done, 'permanent');
			}
			single.sort((a, b) => a - b);
			const { times, scopes } = await drain(f.store, host, 16);
			if (scopes.length !== leaves - single.length) throw new Error('The batch drain left jobs behind.');
			results.push({
				leaves,
				ready: { p50: percentile(reads, 0.5), p99: percentile(reads, 0.99) },
				one: { p50: percentile(single, 0.5), p99: percentile(single, 0.99) },
				batch16: {
					calls: times.length,
					jobs: scopes.length,
					p50: percentile(times, 0.5),
					p99: percentile(times, 0.99),
				},
			});
		}
		report.many = { gate, results };
		for (const { leaves, one } of results) {
			if (one.p50 > gate.p50) failures.push(`many: p50 exceeded ${gate.p50} ms at ${leaves} leaves`);
			if (one.p99 > gate.p99) failures.push(`many: p99 exceeded ${gate.p99} ms at ${leaves} leaves`);
		}
	}

	if (run.includes('hot')) {
		await using f = await fresh();
		await f.admit('one', 1600);
		const hosts = await Promise.all(Array.from({ length: 32 }, (_, index) => f.host(`h${index}`)));
		const times: number[] = [];
		let claimed = 0, completed = 0, busy = 0, claimTimeouts = 0, completionTimeouts = 0;
		const jobs = new Set<string>();
		const start = performance.now();
		const outcomes = await Promise.allSettled(hosts.map(async (host) => {
			for (;;) {
				const begin = performance.now();
				let batch: readonly workflow.JobType[];
				try {
					batch = await f.store.takeBatch(host, definitions, { limit: 16, wait: false });
				} catch (error) {
					if (error instanceof ExecutionError && error.code === 'capacity_busy') busy++;
					else if (error instanceof postgresjs.PostgresError && error.code === '55P03') claimTimeouts++;
					else throw error;
					if (performance.now() - start >= 300_000) throw new Error('Hot claims exceeded the job lease.');
					continue;
				}
				times.push(performance.now() - begin);
				if (batch.length === 0) break;
				claimed += batch.length;
				for (const job of batch) {
					jobs.add(job.claim.jobId);
					try {
						await f.store.complete(job, done, 'permanent');
						completed++;
					} catch (error) {
						if (!(error instanceof postgresjs.PostgresError) || error.code !== '55P03') throw error;
						completionTimeouts++;
					}
				}
			}
		}));
		for (const result of outcomes) if (result.status === 'rejected') throw result.reason;
		const seconds = (performance.now() - start) / 1000;
		times.sort((a, b) => a - b);
		report.hot = {
			hosts: 32,
			claimed,
			unique: jobs.size,
			completed,
			busy,
			claimTimeouts,
			completionTimeouts,
			perSecond: claimed / seconds,
			p50: percentile(times, 0.5),
			p99: percentile(times, 0.99),
		};
		if (jobs.size !== 1600 || claimed !== 1600 || completed !== 1600) {
			failures.push('hot: expected 1,600 distinct claims and completions');
		}
		if (claimTimeouts || completionTimeouts) failures.push('hot: lock timeout during claim or completion');
	}

	if (run.includes('light')) {
		await using f = await fresh();
		await f.admit('heavy', 1500);
		await f.admit('light', 50);
		const { scopes } = await drain(f.store, await f.host('h'), 16);
		if (scopes.length !== 1550 || scopes.filter((scope) => scope === 'light').length !== 50) {
			throw new Error('Expected all heavy and light jobs to finish.');
		}
		const last = scopes.lastIndexOf('light');
		report.light = { heavy: 1500, light: 50, lastLightStart: last + 1, ideal: 100 };
	}

	if (run.includes('weights')) {
		await using f = await fresh();
		const weights = { w1: 1000, w2: 2000, w4: 4000 };
		for (const [scope, weight] of Object.entries(weights)) {
			await f.store.configureScope(scope, { weight });
			await f.admit(scope, 300);
		}
		const host = await f.host('h');
		const scopes: string[] = [];
		while (scopes.length < 280) {
			const batch = await f.store.takeBatch(host, definitions, { limit: 16 });
			if (batch.length === 0) throw new Error('The weight sample ended before 280 claims.');
			scopes.push(...batch.map((job) => job.ref.scope));
			await Promise.all(batch.map((job) => f.store.complete(job, done, 'permanent')));
		}
		const share = Object.fromEntries(
			Object.keys(weights).map((scope) => [scope, scopes.filter((s) => s === scope).length / scopes.length]),
		);
		const expected = { w1: 1 / 7, w2: 2 / 7, w4: 4 / 7 };
		report.weights = { claims: scopes.length, share, expected };
		for (const [scope, target] of Object.entries(expected)) {
			if (Math.abs(share[scope]! - target) > target * 0.05) {
				failures.push(`weights: ${scope} missed its share by over 5%`);
			}
		}
	}

	if (run.includes('tree')) {
		await using f = await fresh();
		for (let t = 0; t < 10; t++) {
			for (let d = 0; d < 5; d++) for (let m = 0; m < 4; m++) await f.admit(`t${t}/d${d}/m${m}`, 5);
		}
		const host = await f.host('h');
		const scopes: string[] = [];
		while (scopes.length < 800) {
			const batch = await f.store.takeBatch(host, definitions, { limit: 16 });
			if (batch.length === 0) throw new Error('The tree sample ended before 800 claims.');
			scopes.push(...batch.map((job) => job.ref.scope));
			await Promise.all(batch.map((job) => f.store.complete(job, done, 'permanent')));
		}
		const count = (depth: number) => {
			const totals = new Map<string, number>();
			for (let t = 0; t < 10; t++) {
				for (let d = 0; d < 5; d++) {
					for (let m = 0; m < 4; m++) totals.set([`t${t}`, `d${d}`, `m${m}`].slice(0, depth).join('/'), 0);
				}
			}
			for (const scope of scopes) {
				const key = scope.split('/').slice(0, depth).join('/');
				totals.set(key, (totals.get(key) ?? 0) + 1);
			}
			return jain([...totals.values()]);
		};
		const levels = { tenants: count(1), departments: count(2), teams: count(3) };
		const gate = 0.95;
		report.tree = { claims: scopes.length, gate, ...levels };
		for (const [level, score] of Object.entries(levels)) {
			if (score < gate) failures.push(`tree: ${level} scored below ${gate}`);
		}
	}

	// Keep every scenario in the report even when the first queue exceeds its budget.
	console.log(JSON.stringify(report, null, 2));
	if (failures.length) process.exitCode = 1;
} finally {
	await database.end({ timeout: 5 });
}
