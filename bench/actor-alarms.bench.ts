// @benchmark optional
/** Measure how long the ordered alarm takes to commit while producers fill one actor's mailbox. */
import { deepEqual, equal } from 'node:assert/strict';
import process from 'node:process';
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/actors/postgres';
import * as actors from '@okikio/workflow/actors';
import { AlarmCounter } from '../tests/workflows/scenarios/actors/counter.ts';

const url = process.env.UTILS_BENCH_DATABASE_URL;
if (!url) throw new TypeError('Set UTILS_BENCH_DATABASE_URL to a disposable PostgreSQL database.');
const database = postgresjs(url, { max: 6, connect_timeout: 5, onnotice() {} });
const store = postgres.open({ database });
const commands = 48;
const queued = 12;
const samples = process.argv.includes('--check') ? 1 : 24;

async function trial(producers: number) {
	const scope = 'alarms-bench-' + crypto.randomUUID();
	const actor = actors.open(AlarmCounter, { scope, id: 'counter', store });
	try {
		await actor.submit({ by: 0, at: Number.MAX_SAFE_INTEGER }, { key: 'arm' });
		equal((await actors.step(AlarmCounter, { scope, store })).type, 'committed');
		const tickets: actors.Ticket[] = [];
		for (let i = 0; i < queued; i++) tickets.push(await actor.submit({ by: 1 }, { key: `queued:${i}` }));

		const start = performance.now();
		const submitted = Promise.allSettled(Array.from({ length: producers }, async (_, lane) => {
			for (let i = lane; i < commands; i += producers) {
				tickets.push(await actor.submit({ by: 1 }, { key: `live:${i}` }));
			}
		}));
		try {
			// Move the deadline across the database clock while producers contend for the same row.
			// The value observed under that lock independently identifies the alarm's required ordinal.
			const [boundary] =
				await database`update utils_actors.actors set alarm_at = 0 where scope = ${scope} returning next`;
			let alarmMs = 0;
			const turns: actors.Ticket[] = [];
			while (turns.length < commands + queued + 1) {
				const turn = await actors.step(AlarmCounter, { scope, store });
				if (turn.type === 'idle') {
					for (const result of await submitted) if (result.status === 'rejected') throw result.reason;
					const retry = await actors.step(AlarmCounter, { scope, store });
					if (retry.type !== 'committed') throw new Error('Expected more ordered commands after producers finished.');
					turns.push(retry.ticket);
				} else {
					if (turn.type !== 'committed') throw new Error(`Unexpected outcome ${turn.type}.`);
					turns.push(turn.ticket);
				}
				if (turns.at(-1)!.sequence === boundary?.next) alarmMs = performance.now() - start;
			}
			const drainMs = performance.now() - start;
			for (const result of await submitted) if (result.status === 'rejected') throw result.reason;
			equal(tickets.length, commands + queued);
			const keys = new Map(tickets.map((ticket) => [ticket.sequence, ticket.key]));
			let tally = 0;
			for (const [index, ticket] of turns.entries()) {
				equal(ticket.sequence, index + 2);
				if (ticket.sequence === boundary?.next) {
					equal(keys.has(ticket.sequence), false);
					tally += 1000;
				} else {
					equal(ticket.key, keys.get(ticket.sequence));
					tally++;
				}
				deepEqual(await actor.status(ticket), { type: 'committed', reply: tally });
			}
			equal(tally, 1000 + commands + queued);
			if (alarmMs <= 0) throw new Error('The alarm did not run at the expected position.');
			return { alarmMs, drainMs, position: boundary?.next };
		} finally {
			await submitted;
		}
	} finally {
		await database.begin(async (sql) => {
			await sql`delete from utils_actors.messages where scope = ${scope}`;
			await sql`delete from utils_actors.actors where scope = ${scope}`;
		});
	}
}

try {
	await postgres.migrate({ database });
	const [settings] = await database`select current_setting('server_version') as version,
		current_setting('fsync') as fsync, current_setting('synchronous_commit') as synchronous_commit`;
	const producers = [1, 4] as const;
	const results = { 1: [], 4: [] } as Record<1 | 4, Awaited<ReturnType<typeof trial>>[]>;
	for (const count of producers) await trial(count);
	for (let i = 0; i < samples; i++) {
		for (const count of i % 2 === 0 ? producers : [4, 1] as const) results[count].push(await trial(count));
	}
	console.log(JSON.stringify(
		{
			runtime: process.version,
			host: `${process.platform}/${process.arch}`,
			database: settings,
			commands,
			queued,
			results,
		},
		null,
		2,
	));
} finally {
	await database.end({ timeout: 2 });
}
