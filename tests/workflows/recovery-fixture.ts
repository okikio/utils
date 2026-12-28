import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { after, before } from 'node:test';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Sql } from 'postgres';
import { ownSchema } from './fixtures/database.ts';
import * as workflow from '@okikio/workflow';
import * as postgres from '@okikio/storage/workflow/postgres';
import { Parse } from './scenarios/import.ts';
import { Acquire } from './scenarios/research.ts';
import { digest } from './scenarios/contracts.ts';
import * as images from '../fixtures/images.ts';

const image = images.Postgres;

/** Repository root used to launch child processes from consistent paths. */
const root = fileURLToPath(new URL('../../', import.meta.url));

/** Child processes owned by the recovery suite. */
const processes = new Set<ChildProcess>();

/** Outstanding exit notifications joined during shutdown. */
const exits = new Set<Promise<unknown>>();

/** Own resources until the suite finishes even if setup fails. */
const cleanup = new AsyncDisposableStack();

let container: StartedPostgreSqlContainer | undefined;

/** Connection shared by the suite after database setup. */
let sql: Sql;

/** Database URL supplied by the integration environment. */
let url: string;

/** Provider process used by the workflow recovery scenario. */
let provider: Child;

/** Bound condition waits by a deadline and report the last observed error instead of sleeping for assumed progress. */
async function until<Value>(read: () => Promise<Value | undefined | false>, timeout = 15_000): Promise<Value> {
	const signal = AbortSignal.timeout(timeout);
	let last: unknown;
	while (!signal.aborted) {
		try {
			const value = await read();
			if (value !== false && value !== undefined) return value;
		} catch (error) {
			last = error;
		}
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error('Condition did not become true before its deadline.', { cause: last });
}

/** Child output is only a test barrier. Durable state remains in PostgreSQL. Each replacement starts with no JS state. */
class Child {
	readonly child: ChildProcess;
	readonly events: Record<string, unknown>[] = [];
	readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
	#stderr = '';
	constructor(name: 'host' | 'provider', environment: Record<string, string>, runtime = 'node') {
		const file = `tests/workflows/scenarios/${name}.ts`;
		const command = runtime === 'deno' ? process.env.DENO_BIN ?? 'deno' : process.execPath;
		const args = runtime === 'deno' ? ['run', '-A', file] : [file];
		this.child = spawn(command, args, {
			cwd: root,
			env: { ...process.env, ...environment },
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		processes.add(this.child);
		let pending = '';
		this.child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
			pending += chunk;
			for (;;) {
				const end = pending.indexOf('\n');
				if (end < 0) break;
				const line = pending.slice(0, end);
				pending = pending.slice(end + 1);
				try {
					this.events.push(JSON.parse(line));
				} catch { /* Runtime diagnostics are not barriers. */ }
			}
		});
		this.child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
			this.#stderr = (this.#stderr + chunk).slice(-16_384);
		});
		this.exited = new Promise((resolve, reject) => {
			this.child.once('error', reject);
			this.child.once('exit', (code, signal) => {
				processes.delete(this.child);
				resolve({ code, signal });
			});
		});
		exits.add(this.exited);
		void this.exited.finally(() => exits.delete(this.exited)).catch(() => {});
	}
	async event(name: string): Promise<Record<string, unknown>> {
		return await until(async () => {
			const event = this.events.find((entry) => entry.event === name || entry.name === name);
			if (event) return event;
			if (this.child.exitCode !== null || this.child.signalCode !== null) {
				throw new Error(`Child exited: ${this.#stderr}`);
			}
			return undefined;
		});
	}
	async ready(): Promise<string> {
		const event = await this.event('listening');
		const origin = `http://127.0.0.1:${event.port}`;
		try {
			await until(async () => {
				const response = await fetch(`${origin}/ready`, { signal: AbortSignal.timeout(1000) });
				await response.body?.cancel();
				return response.ok && origin;
			});
		} catch (cause) {
			// A refused port can hide a child startup fault; retain its bounded diagnostics.
			throw new Error(
				`Child readiness failed (exit=${this.child.exitCode}, signal=${this.child.signalCode}): ${this.#stderr}`,
				{ cause },
			);
		}
		return origin;
	}
	async kill(): Promise<void> {
		this.child.kill('SIGCONT');
		this.child.kill('SIGKILL');
		await this.exited;
	}
	async close(): Promise<void> {
		if (!processes.has(this.child)) return;
		this.child.kill('SIGCONT');
		this.child.kill('SIGTERM');
		const done = await Promise.race([
			this.exited.then(() => true),
			new Promise<false>((resolve) => setTimeout(() => resolve(false), 2000)),
		]);
		if (!done) await this.kill();
	}
}

/** Start a worker for the selected recovery scenario. */
function host(namespace: string, pause = '', runtime = 'node', environment: Record<string, string> = {}): Child {
	return new Child('host', {
		DATABASE_URL: url,
		WORKFLOW_NAMESPACE: namespace,
		PROVIDER_URL: `http://127.0.0.1:${provider.events.find((entry) => entry.event === 'listening')!.port}`,
		PAUSE_AT: pause,
		...environment,
	}, runtime);
}

/** One request transaction admits the import with its immutable source. No executor is necessary to accept work. */
async function source(client: workflow.Client, body = 'name\nAda\nGrace') {
	const scope = crypto.randomUUID();
	const source = crypto.randomUUID();
	const input = { scope, source, revision: 1, digest: await digest(body) };
	const ref = await postgres.begin(sql, async (transaction) => {
		await transaction`insert into sources(scope,id,revision,digest,body) values (${scope},${source},1,${input.digest},${body})`;
		return await client.in(transaction).submit(Parse, input, { scope, key: `source:${source}` });
	});
	return { input, ref };
}

/** Commit a fresh research grant and its first durable job in the same transaction so no accepted job can precede its domain authority. */
async function research(client: workflow.Client, expires = 10_000) {
	const input = {
		scope: crypto.randomUUID(),
		research: crypto.randomUUID(),
		grant: crypto.randomUUID(),
		url: 'https://fixture.invalid/evidence',
		expiresAt: new Date(Date.now() + expires).toISOString(),
	};
	const ref = await postgres.begin(sql, async (transaction) => {
		await transaction`insert into research(scope,id,grant_id,expires_at) values (${input.scope},${input.research},${input.grant},${input.expiresAt})`;
		return await client.in(transaction).submit(Acquire, input, {
			scope: input.scope,
			key: `research:${input.research}`,
		});
	});
	return { input, ref };
}
/** Attach database setup and teardown to the enclosing suite. */
export function lifecycle() {
	before(async (test) => {
		const supplied = process.env.UTILS_WORKFLOW_TEST_DATABASE_URL;
		if (supplied !== undefined) {
			const parsed = new URL(supplied);
			const database = decodeURIComponent(parsed.pathname.slice(1)).toLowerCase();
			if (
				!['postgres:', 'postgresql:'].includes(parsed.protocol) || database.trim() === '' ||
				database === 'postgres' || database.startsWith('template') ||
				parsed.searchParams.has('database') || parsed.searchParams.has('dbname')
			) {
				throw new Error(
					'Recovery tests require a named disposable PostgreSQL database, never postgres or template databases.',
				);
			}
			url = supplied;
			test.diagnostic(
				'Process-crash checks against the supplied real PostgreSQL database; no container test.',
			);
		} else {
			container = await new PostgreSqlContainer(image).withDatabase('workflows').withUsername('fixture').withPassword(
				'fixture',
			).start();
			cleanup.defer(async () => {
				await container!.stop();
			});
			url = container.getConnectionUri();
			test.diagnostic('Process-crash checks against the pinned PostgreSQL container.');
		}
		const owned = cleanup.use(await ownSchema(url, 12));
		url = owned.url;
		sql = owned.database;
		await postgres.migrate({ database: sql });
		await sql.unsafe(await readFile(new URL('./scenarios/schema.sql', import.meta.url), 'utf8'));
		cleanup.defer(async () => {
			for (const child of processes) child.kill('SIGKILL');
			await Promise.allSettled([...exits]);
		});
		provider = new Child('provider', { DATABASE_URL: url });
		await provider.ready();
	});

	after(async () => {
		await cleanup.disposeAsync();
	});
}

/** Replace the provider at the port held by the previous process. */
function restartProvider(port: number | string) {
	provider = new Child('provider', { DATABASE_URL: url, PORT: String(port) });
}

export { Child, cleanup, exits, host, processes, provider, research, restartProvider, root, source, sql, until, url };
