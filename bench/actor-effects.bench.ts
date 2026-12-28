// @benchmark optional
/** Measure actor settlement and transactional sink delivery separately on one disposable PostgreSQL home. */
import process from 'node:process';
import postgresjs from 'postgres';
import * as actors from '@okikio/workflow/actors';
import * as context from '@okikio/context';
import * as postgres from '@okikio/storage/actors/postgres';
import * as outbox from '@okikio/storage/outbox/postgres';
import * as delivery from '@okikio/storage/outbox/effect';
import { NotedCounter, prepare, receiver } from '../tests/workflows/scenarios/actors/effects.ts';

const url = process.env.UTILS_BENCH_DATABASE_URL;
if (!url) throw new TypeError('Set UTILS_BENCH_DATABASE_URL to a disposable PostgreSQL database.');
const database = postgresjs(url, { max: 4, connect_timeout: 5, onnotice() {} });
const count = 24;
const repeats = 24;

async function trial(limit: number) {
	const namespace = `actor-effects-${crypto.randomUUID()}`;
	const store = postgres.open({ database, outbox: { namespace } });
	const box = outbox.open({ database, namespace });
	const actor = actors.open(NotedCounter, { store, scope: namespace, id: 'counter' });
	const handler = receiver(database, namespace);
	await using ctx = context.create({ id: namespace });
	try {
		for (let i = 0; i < count; i++) await actor.submit({ by: 1 }, { key: String(i) });
		const started = performance.now();
		for (let i = 0; i < count; i++) {
			const turn = await actors.step(NotedCounter, { scope: namespace, store });
			if (turn.type !== 'committed') throw new Error(`Unexpected turn outcome ${turn.type}.`);
		}
		const settled = performance.now();
		for (let batch = 0; batch < Math.ceil(count / limit); batch++) {
			await delivery.dispatch(ctx, box, [handler], { limit });
		}
		const delivered = performance.now();
		return { settleMs: settled - started, deliverMs: delivered - settled };
	} finally {
		await database.begin(async (transaction) => {
			await transaction`delete from actor_effect_notes where namespace = ${namespace}`;
			await transaction`delete from actor_effect_inbox where namespace = ${namespace}`;
			await transaction`delete from utils_outbox.messages where namespace = ${namespace}`;
			await transaction`delete from utils_outbox.policies where namespace = ${namespace}`;
			await transaction`delete from utils_actors.messages where scope = ${namespace}`;
			await transaction`delete from utils_actors.actors where scope = ${namespace}`;
		});
	}
}

try {
	await postgres.migrate({ database });
	await outbox.migrate({ database });
	await prepare(database);
	const [settings] = await database`select current_setting('server_version') as version,
		current_setting('fsync') as fsync, current_setting('synchronous_commit') as synchronous_commit`;
	const results = { 1: [], 8: [] } as Record<1 | 8, Awaited<ReturnType<typeof trial>>[]>;
	await trial(1);
	await trial(8);
	for (let i = 0; i < repeats; i++) {
		for (const limit of i % 2 === 0 ? [1, 8] as const : [8, 1] as const) results[limit].push(await trial(limit));
	}
	console.log(JSON.stringify(
		{
			runtime: process.version,
			host: `${process.platform}/${process.arch}`,
			database: settings,
			commands: count,
			results,
		},
		null,
		2,
	));
} finally {
	await database.end();
}
