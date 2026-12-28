import { env as hostEnv, execPath } from 'node:process';
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { after, before } from 'node:test';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Sql } from 'postgres';
import { ownSchema } from './fixtures/database.ts';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as images from '../fixtures/images.ts';

/** Own resources until the suite finishes even if setup fails. */
const cleanup = new AsyncDisposableStack();

let container: StartedPostgreSqlContainer | undefined;

let databaseUrl: string;

/** Connection shared by the suite after database setup. */
let sql: Sql;

/** Repository root used to launch child processes from consistent paths. */
const root = fileURLToPath(new URL('../../', import.meta.url));

/** Initial cursor and work bound for continuation scenarios. */
const input = { cursor: 0, until: 2, mode: 'basic' as const };

/** Bound every external gate; a child notification alone is never the durable crash-boundary proof. */
async function bounded<Value>(pending: Promise<Value>): Promise<Value> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			pending,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error('Continuation fixture timed out.')), 15_000);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** Poll the observation until it succeeds or the test deadline expires. */
async function until<Value>(read: () => Promise<Value | undefined | false>): Promise<Value> {
	const expires = Date.now() + 15_000;
	while (Date.now() < expires) {
		const value = await read();
		if (value !== undefined && value !== false) return value;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error('The required durable continuation state did not appear.');
}

/** Stop the child and wait for its exit. */
async function kill(child: ChildProcess): Promise<void> {
	if (child.exitCode === null && child.signalCode === null) {
		const exited = once(child, 'exit');
		child.kill('SIGKILL');
		await bounded(exited);
	}
}

/**
 * Launch a fresh continuation worker and expose a separate, bounded crash gate.
 * Process IDs reject another child's notification. A gate only synchronizes the
 * test; the surrounding database assertions establish the durable boundary.
 */
async function start(namespace: string, hold?: 'rollover' | 'cleanup') {
	const child = spawn(execPath, ['tests/workflows/scenarios/continuation.ts'], {
		cwd: root,
		stdio: ['ignore', 'pipe', 'pipe'],
		env: {
			...hostEnv,
			DATABASE_URL: databaseUrl,
			CONTINUATION_NAMESPACE: namespace,
			HOLD_ROLLOVER: String(hold === 'rollover'),
			HOLD_CLEANUP: String(hold === 'cleanup'),
		},
	});
	cleanup.defer(() => kill(child));
	const ready = Promise.withResolvers<void>();
	const gate = Promise.withResolvers<void>();
	// A test may need only startup; retain handlers for an early child failure in either observation.
	void ready.promise.catch(() => {});
	void gate.promise.catch(() => {});
	let pending = '';
	let stderr = '';
	child.stderr!.on('data', (chunk) => stderr += String(chunk));
	child.stdout!.on('data', (chunk) => {
		pending += String(chunk);
		while (pending.includes('\n')) {
			const end = pending.indexOf('\n');
			const line = pending.slice(0, end);
			pending = pending.slice(end + 1);
			try {
				const message = JSON.parse(line) as { ready?: boolean; gate?: string; pid?: number };
				if (message.pid !== child.pid) throw new Error('Unexpected fixture process identity.');
				if (message.ready) ready.resolve();
				if (message.gate === hold) gate.resolve();
			} catch (error) {
				ready.reject(error);
				gate.reject(error);
			}
		}
	});
	child.once('error', (error) => {
		ready.reject(error);
		gate.reject(error);
	});
	child.once('exit', (code, signal) => {
		const error = new Error(`Continuation worker exited (${code ?? signal}): ${stderr}`);
		ready.reject(error);
		gate.reject(error);
	});
	await bounded(ready.promise);
	return { child, gate: () => bounded(gate.promise) };
}
/** Attach database setup and teardown to the enclosing suite. */
export function lifecycle() {
	before(async () => {
		const supplied = hostEnv.UTILS_WORKFLOW_TEST_DATABASE_URL;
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
		const owned = cleanup.use(await ownSchema(databaseUrl, 12));
		databaseUrl = owned.url;
		sql = owned.database;
		await postgres.migrate({ database: sql });
		await sql`create table utils_continuation_writes(
 namespace text not null, run uuid not null, job uuid not null, label text not null, cursor integer not null, pid integer not null)`;
	});

	after(async () => {
		await cleanup.disposeAsync();
	});
}

export { bounded, cleanup, input, kill, root, sql, start, until };
