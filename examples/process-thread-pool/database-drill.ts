/** Start, crash, restart, and discard a PostgreSQL cluster created by this executable. */
import '@okikio/dispose/polyfill';
import { equal, rejects } from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import postgresjs from 'postgres';
import * as actorStore from '@okikio/storage/actors/postgres';
import * as storage from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import * as actors from '@okikio/workflow/actors';
import { drill } from './drill.ts';
import { Packing, Policy, Stock } from './order.ts';
import { route } from './partition.ts';

const pg = process.env.PACKING_POSTGRES_BIN ?? '';
if (!pg) throw new Error('Set PACKING_POSTGRES_BIN to the PostgreSQL 18 bin directory.');
const command = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'utils-packing-'));
const data = join(directory, 'data');
let initialized = false;
await using cleanup = new AsyncDisposableStack();
cleanup.defer(async () => {
	if (initialized) {
		try {
			await control('status');
			await control('-m', 'fast', '-w', 'stop');
		} catch (error) {
			// pg_ctl status exits with 3 when the owned server is already down.
			if ((error as { code?: unknown }).code !== 3) throw error;
		}
	}
	await rm(directory, { recursive: true, force: true });
});
const origin = '127.0.0.1';
async function port(): Promise<number> {
	const socket = createServer();
	await new Promise<void>((resolve, reject) => {
		socket.once('error', reject);
		socket.listen(0, origin, resolve);
	});
	const address = socket.address();
	await new Promise<void>((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));
	if (!address || typeof address === 'string') throw new Error('Expected a local TCP port.');
	return address.port;
}
const localPort = await port();
const url = `postgres://packing@${origin}:${localPort}/postgres`;

function control(...args: string[]) {
	return command(join(pg, 'pg_ctl'), ['-D', data, ...args], { timeout: 20_000 });
}
await command(join(pg, 'initdb'), ['-D', data, '-U', 'packing', '-A', 'trust'], { timeout: 20_000 });
initialized = true;
const server = {
	async start() {
		await control('-l', join(directory, 'server.log'), '-o', `-h ${origin} -p ${localPort} -k ""`, '-w', 'start');
	},
	async crash() {
		await control('-m', 'immediate', '-w', 'stop');
	},
};
await server.start();
console.log(await drill(url, 'orchestrator'));
console.log(await drill(url, 'move'));
const completed = await drill(url, 'database', server);
console.log(completed);

/** Exercise reversible catalog damage and incompatible migration metadata in this disposable cluster only. */
const database = postgresjs(url, { max: 2, onnotice() {} });
cleanup.defer(() => database.end({ timeout: 2 }));
const start = performance.now();
await database`alter table utils_actors.messages rename to messages_drill`;
try {
	await rejects(actorStore.migrate({ database }), /unknown or incomplete/u);
} finally {
	await database`alter table utils_actors.messages_drill rename to messages`;
}
await actorStore.migrate({ database });
console.log(
	JSON.stringify({
		scenario: 'catalog',
		stage: 'actor migration rejected missing table and passed after restoration',
		elapsedMs: Math.round(performance.now() - start),
	}),
);

const saved = await storage.migrationStatus({ database });
const migration = performance.now();
await database`update utils_workflow.version set version=${saved.target + 1}`;
try {
	equal((await storage.migrationStatus({ database })).state, 'incompatible');
	await rejects(storage.migrate({ database }), { code: 'schema_version' });
	equal((await storage.migrationStatus({ database })).current, saved.target + 1);
} finally {
	await database`update utils_workflow.version set version=${saved.target}`;
}
await storage.migrate({ database });
console.log(
	JSON.stringify({
		scenario: 'catalog',
		stage: 'workflow migration rejected a newer revision and passed after restoration',
		elapsedMs: Math.round(performance.now() - migration),
	}),
);

// An older version marker forces the real migrator down its upgrade path.
// The event hook fails a DDL statement inside that transaction.
const expired = AbortSignal.timeout(20_000);
const drainStart = performance.now();
while ((await storage.migrationStatus({ database })).activeWorkers) {
	await pause(100, undefined, { signal: expired });
}
console.log(
	JSON.stringify({
		scenario: 'catalog',
		stage: 'waited for killed worker registrations to expire',
		elapsedMs: Math.round(performance.now() - drainStart),
	}),
);
const failedUpgrade = performance.now();
await database`create function public.stop_packing_migration() returns event_trigger language plpgsql
	as $$ begin raise exception 'packing drill interrupted migration'; end $$`;
await database`create event trigger stop_packing_migration on ddl_command_end
	when tag in ('CREATE TABLE') execute function public.stop_packing_migration()`;
await database`update utils_workflow.version set version=${saved.target - 1}`;
try {
	await rejects(storage.migrate({ database }), /packing drill interrupted migration/u);
	equal((await storage.migrationStatus({ database })).current, saved.target - 1);
} finally {
	await database`drop event trigger stop_packing_migration`;
}
await storage.migrate({ database });
equal((await storage.migrationStatus({ database })).state, 'current');
await database`drop function public.stop_packing_migration()`;
console.log(
	JSON.stringify({
		scenario: 'catalog',
		stage: 'failed migration rolled back and ran again',
		elapsedMs: Math.round(performance.now() - failedUpgrade),
	}),
);

// Capture one consistent copy of both stores before damaging a business row.
const archive = join(directory, 'packing.dump');
const backupRoute = cleanup.use(await route(new URL(url), 0));
const backupStart = performance.now();
await command(join(pg, 'pg_dump'), ['--format=custom', '--file', archive, '--dbname', backupRoute.url], {
	timeout: 20_000,
});
const backupMs = performance.now() - backupStart;
const archiveBytes = (await stat(archive)).size;
const damaged = performance.now();
await database`update utils_actors.actors set state='{"invalid":true}'::jsonb where scope=${completed.namespace}`;
const actorDatabase = actorStore.open({ database });
const inventory = actors.open(Stock, { store: actorDatabase, scope: completed.namespace, id: 'sku-9' });
const later = await inventory.submit(1, { key: 'after-damage' });
equal((await actors.step(Stock, { scope: completed.namespace, store: actorDatabase })).type, 'blocked');
equal((await inventory.status(later)).type, 'blocked');

await database`create database packing_restore`;
const restoredUrl = new URL(url);
restoredUrl.pathname = '/packing_restore';
const restoreRoute = cleanup.use(await route(restoredUrl, 0));
const restoreStart = performance.now();
await command(join(pg, 'pg_restore'), ['--exit-on-error', '--dbname', restoreRoute.url, archive], { timeout: 20_000 });
const restoreMs = performance.now() - restoreStart;
const restoreCycles = restoreRoute.queryCycles();
const validationStart = performance.now();
const restored = postgresjs(restoreRoute.url, { max: 2, onnotice() {} });
cleanup.defer(() => restored.end({ timeout: 2 }));
await using history = storage.open({ database: restored, namespace: completed.namespace, notifications: false });
const client = workflow.client({ store: history, policy: Policy });
const ref = await client.submit(Packing, { id: 'order-712', quantity: 3 }, {
	scope: completed.namespace,
	key: 'order-712',
});
equal(ref.id, completed.id);
const result = await client.wait(Packing, ref, { signal: AbortSignal.timeout(5000) });
equal(result.remaining, 7);
equal(result.boxes, 2);
const commands = await restored`select key,reply from utils_actors.messages where scope=${completed.namespace}`;
equal(commands.length, 1);
equal(commands[0]?.key, 'order-712:reserve');
equal(commands[0]?.reply, 7);
const states = await restored`select state from utils_actors.actors where scope=${completed.namespace}`;
equal(states[0]?.state, 7);
console.log(
	JSON.stringify({
		scenario: 'restore',
		stage: 'invalid actor state blocked; restored order and one reservation from backup',
		elapsedMs: Math.round(performance.now() - damaged),
		backupMs,
		restoreMs,
		validationMs: performance.now() - validationStart,
		archiveBytes,
		cycles: {
			backup: backupRoute.queryCycles(),
			restore: restoreCycles,
			validation: restoreRoute.queryCycles() - restoreCycles,
		},
		reservations: commands.length,
	}),
);
