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
import postgresjs from 'postgres';
import type { Sql } from 'postgres';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import * as context from '@okikio/context';
import * as local from '@okikio/activity/local';
import * as resource from '@okikio/capability/resource';
import { Engine } from './scenarios/events.ts';
import { Program, ProgramLive, WorkLive } from './scenarios/execution.ts';
import * as images from '../fixtures/images.ts';

let container: StartedPostgreSqlContainer | undefined;

/** Explicit local checks can borrow an isolated PostgreSQL instance; ordinary runs own a container. */
let databaseUrl: string;

/** Connection shared by the suite after database setup. */
let sql: Sql;

/** Live child processes that must be joined at teardown. */
const children = new Set<ChildProcess>();

/** Track outstanding queries by the process that issued them. */
const queries = new WeakMap<ChildProcess, string[]>();

const root = fileURLToPath(new URL('../../', import.meta.url));

/** Poll the observation until it succeeds or the test deadline expires. */
async function until<Value>(read: () => Promise<Value | undefined | false>): Promise<Value> {
	const deadline = Date.now() + 15_000;
	while (Date.now() < deadline) {
		const value = await read();
		if (value !== undefined && value !== false) return value;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error('The expected saved state did not appear.');
}

/** Start an independently owned worker with selected polling and tracing settings, retaining its emitted SQL separately from readiness. */
async function start(
	namespace: string,
	options: { notifications?: boolean; poll?: number; trace?: boolean; short?: boolean } = {},
): Promise<ChildProcess> {
	const child = spawn(execPath, ['tests/workflows/scenarios/execution.ts'], {
		cwd: root,
		stdio: ['ignore', 'pipe', 'pipe'],
		env: {
			...hostEnv,
			DATABASE_URL: databaseUrl,
			EXECUTION_NAMESPACE: namespace,
			SHORT_BRANCH: String(options.short ?? false),
			TRACE_QUERIES: options.trace ? 'true' : '',
			NOTIFICATIONS: String(options.notifications ?? true),
			POLL_INTERVAL: String(options.poll ?? 60_000),
		},
	});
	children.add(child);
	const statements: string[] = [];
	queries.set(child, statements);
	let pending = '';
	child.stdout!.on('data', (chunk) => {
		pending += String(chunk);
		for (;;) {
			const end = pending.indexOf('\n');
			if (end < 0) break;
			const line = pending.slice(0, end);
			pending = pending.slice(end + 1);
			const item = JSON.parse(line) as { query?: string };
			if (item.query) statements.push(item.query);
		}
	});
	let stderr = '';
	child.stderr!.on('data', (chunk) => {
		stderr += String(chunk);
	});
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`Worker startup timed out: ${stderr}`)), 15_000);
		child.stdout!.on('data', (chunk) => {
			if (String(chunk).includes('"ready":true')) {
				clearTimeout(timer);
				resolve();
			}
		});
		child.once('error', (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.once('exit', () => {
			clearTimeout(timer);
			reject(new Error(`Worker exited: ${stderr}`));
		});
	});
	return child;
}

/** Stop the child and wait for its exit. */
async function kill(child: ChildProcess): Promise<void> {
	if (child.exitCode !== null || child.signalCode !== null) return;
	const exited = once(child, 'exit');
	child.kill('SIGKILL');
	await exited;
	children.delete(child);
}

/** Use the standard local provider with the exact activity implementation registered by the background worker. */
async function runLocal(
	mode: 'parallel' | 'map' | 'settle' | 'retry' | 'race' | 'timer' | 'until',
): Promise<readonly number[]> {
	await using parent = context.create({ id: `local:${mode}` });
	await using resources = resource.create(resource.implementations(), { ctx: parent, host: {} });
	await using ctx = await workflow.context({
		definition: Program,
		input: { mode },
		runId: `local:${mode}`,
		ctx: parent,
	});
	await using scheduler = workflow.scheduler({
		async command(ctx, command) {
			if (command.type === 'sleep') {
				await ctx.clock.sleep(command.duration.total({ unit: 'milliseconds' }), ctx.signal);
				return workflow.success(ctx.clock.now());
			}
			if (command.type === 'sleep-until') {
				await ctx.clock.sleep(
					Math.max(0, Temporal.Instant.from(command.until).epochMilliseconds - ctx.clock.now().epochMilliseconds),
					ctx.signal,
				);
				return workflow.success(command.until);
			}
			throw new Error(`Unexpected local command: ${command.type}`);
		},
	});
	await using registration = await scheduler.register({
		engine: Engine,
		hostId: `local:${mode}`,
		capacity: 2,
		provider: local.create({ engine: Engine, implementations: [WorkLive], resources }),
	});
	void registration;
	return await workflow.run({ ctx, implementation: ProgramLive, scheduler });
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
			databaseUrl = container.getConnectionUri();
		}
		sql = postgresjs(databaseUrl, { max: 12, onnotice() {} });
		await postgres.migrate({ database: sql });
	});

	after(async () => {
		await Promise.all([...children].map(kill));
		await sql?.end({ timeout: 2 });
		await container?.stop();
	});
}

export { children, databaseUrl, kill, queries, runLocal, sql, start, until };
