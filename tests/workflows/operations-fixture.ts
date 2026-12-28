import { env as hostEnv, execPath } from 'node:process';
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { after, before } from 'node:test';
import type { TestContext } from 'node:test';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Sql } from 'postgres';
import { ownSchema } from './fixtures/database.ts';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { encode, identity } from '@okikio/workflow/execution';
import { Engine } from './scenarios/events.ts';
import { Policy, Program, Work } from './scenarios/execution.ts';
import * as images from '../fixtures/images.ts';

/** Own resources until the suite finishes even if setup fails. */
const cleanup = new AsyncDisposableStack();

let container: StartedPostgreSqlContainer | undefined;

let databaseUrl: string;

/** Connection shared by the suite after database setup. */
let sql: Sql;

/** Repository root used to launch child processes from consistent paths. */
const root = fileURLToPath(new URL('../../', import.meta.url));

const tables = [
	'runs',
	'jobs',
	'attempts',
	'instructions',
	'cleanups',
	'receipts',
	'events',
	'progress',
	'audit',
	'run_events',
] as const;

/** Execution limits shared across the database scenarios. */
const policy = workflow.PolicySchema.parse({ ...Policy, claims: { ...Policy.claims, leaseMs: 10_000 } });

/** Build a control request for the expected revision. */
const control = (revision: number) => ({ actor: 'operations-test', reason: 'Planned maintenance.', revision });

/** Successful outcome supplied to the store. */
const success = (value: unknown): workflow.OutcomeType => ({
	type: 'success',
	value: encode(value, policy.limits.resultBytes),
});

/**
 * Turn the shared schema back into revision 3: drain every host, then drop what revision 4 added. Existing rows keep
 * their values, so the next migration exercises the real upgrade path.
 */
async function revisionThree() {
	await sql`update utils_workflow.hosts set draining=true`;
	await sql`drop table utils_workflow.nodes`;
	await sql`drop table utils_workflow.scopes`;
	await sql`drop table utils_workflow.constraints`;
	await sql`drop table utils_workflow.capacity`;
	await sql`alter table utils_workflow.runs drop column priority`;
	await sql`alter table utils_workflow.jobs drop column leaf, drop column lane, drop column class, drop column demand,
 drop column cost, drop column charged, drop column constraints`;
	await sql`update utils_workflow.version set version=3 where id`;
}

/** Wait up to 5 s for `ready()` to hold. Notices arrive on their own connection after the commit. */
async function waitFor(ready: () => boolean) {
	const end = Date.now() + 5000;
	while (!ready()) {
		if (Date.now() > end) throw new Error('Timed out waiting for a notice.');
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

/** Register a namespace-local executor and client; the test releases the host before closing its store and borrows the suite database. */
async function fixture(t: TestContext, selected = policy) {
	const namespace = crypto.randomUUID();
	const store = postgres.open({ database: sql, namespace, notifications: false });
	const client = workflow.client({ store, policy: selected });
	const host = await store.register('operations', [identity(Work), identity(Program)], Engine.id, {
		activations: 4,
		activities: 4,
	}, 60_000);
	t.after(async () => {
		await store.leave(host);
		await store[Symbol.asyncDispose]();
	});
	return { namespace, store, client, host };
}

/** Poll the observation until it succeeds or the test deadline expires. */
async function until<Value>(read: () => Promise<Value | undefined | false>): Promise<Value> {
	const deadline = Date.now() + 15_000;
	while (Date.now() < deadline) {
		const value = await read();
		if (value !== undefined && value !== false) return value;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error('Expected durable state did not appear.');
}

/** Stop the scenario host before inspecting durable state. */
async function stop(child: ChildProcess): Promise<void> {
	if (child.exitCode === null && child.signalCode === null) {
		const exited = once(child, 'exit', { signal: AbortSignal.timeout(5_000) });
		child.kill('SIGKILL');
		await exited;
	}
}

/** Start the execution worker for operational controls and register shutdown before polling its visible ready state. */
async function start(namespace: string): Promise<ChildProcess> {
	const child = spawn(execPath, ['tests/workflows/scenarios/execution.ts'], {
		cwd: root,
		stdio: ['ignore', 'pipe', 'pipe'],
		env: {
			...hostEnv,
			DATABASE_URL: databaseUrl,
			EXECUTION_NAMESPACE: namespace,
			POLL_INTERVAL: '25',
			NOTIFICATIONS: 'false',
		},
	});
	cleanup.defer(() => stop(child));
	let stderr = '', ready = false;
	child.stderr!.on('data', (chunk) => {
		stderr += String(chunk);
	});
	child.stdout!.on('data', (chunk) => {
		if (String(chunk).includes('"ready":true')) ready = true;
	});
	await until(async () => {
		if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Worker exited: ${stderr}`);
		return ready;
	});
	return child;
}

/** Count rows across the tracked workflow tables in one namespace so deletion assertions cannot pass after clearing only the primary run row. */
async function count(namespace: string): Promise<number> {
	let total = 0;
	for (const table of tables) {
		const rows = await sql`select count(*)::integer as count from ${
			sql(`utils_workflow.${table}`)
		} where namespace=${namespace}`;
		total += rows[0]!.count;
	}
	return total;
}

/** Move stored timestamps back to exercise retention boundaries. */
async function age(ref: workflow.ReferenceType, milliseconds = 120_000): Promise<void> {
	// Only retained timestamps are adjusted; completion/cleanup/claims still use the real public adapter.
	await sql`update utils_workflow.runs set finished_at=clock_timestamp()-${milliseconds}*interval '1 millisecond'
 where namespace=${ref.namespace} and family=${ref.id} and state in ('completed','failed','cancelled','continued')`;
}
/** Attach database setup and teardown to the enclosing suite. */
export function lifecycle() {
	before(async () => {
		const supplied = hostEnv.UTILS_WORKFLOW_OPERATIONS_DATABASE_URL;
		if (supplied !== undefined) databaseUrl = supplied;
		else {
			container = await new PostgreSqlContainer(
				images.Postgres,
			).start();
			cleanup.defer(async () => {
				await container!.stop();
			});
			databaseUrl = container.getConnectionUri();
		}
		// These migration tests own and replace the entire execution schema. Never borrow the ordinary suite's URL.
		if (supplied !== undefined && new URL(supplied).pathname === '/postgres') {
			throw new Error('Operations tests require a dedicated disposable database, not the postgres database.');
		}
		const owned = cleanup.use(await ownSchema(databaseUrl, 12));
		databaseUrl = owned.url;
		sql = owned.database;
	});

	after(async () => {
		await cleanup.disposeAsync();
	});
}

export {
	age,
	cleanup,
	control,
	count,
	fixture,
	policy,
	revisionThree,
	root,
	sql,
	start,
	stop,
	success,
	until,
	waitFor,
};
