/** Each routed PostgreSQL home owns both actor settlement and its local outbox. */
import { it } from 'node:test';
import { expect } from '@std/expect';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import postgresjs from 'postgres';
import { AsyncDisposableStack } from '@okikio/dispose';
import * as actors from '@okikio/workflow/actors';
import * as context from '@okikio/context';
import * as postgres from '@okikio/storage/actors/postgres';
import * as outbox from '@okikio/storage/outbox/postgres';
import * as delivery from '@okikio/storage/outbox/effect';
import { toDatabase } from '@okikio/sql/postgres/postgresjs';
import type { Database } from '@okikio/sql/postgres';
import { Postgres } from '../fixtures/images.ts';
import { NotedCounter, prepare, receiver } from './scenarios/actors/effects.ts';
import { Counter } from './scenarios/actors/counter.ts';

function home(database: ReturnType<typeof postgresjs>) {
	const namespace = 'actors';
	const sql = toDatabase(database);
	let reads = 0;
	const observed: Database = {
		begin: (work, options) => sql.begin(work, options),
		run(query, options) {
			reads++;
			return sql.run(query, options);
		},
	};
	return {
		database,
		store: postgres.open({
			database: observed,
			outbox: { namespace },
		}),
		reads: () => reads,
		box: outbox.open({ database, namespace }),
		handler: receiver(database, namespace),
	};
}

it(
	'routes two scopes to independent databases and relays only from each local outbox',
	{ timeout: 120_000 },
	async () => {
		await using owners = new AsyncDisposableStack();
		const homes = new Map<string, ReturnType<typeof home>>();
		for (const scope of ['east', 'west']) {
			const sql = await new PostgreSqlContainer(Postgres).withDatabase('actor_shard').start();
			owners.defer(async () => void await sql.stop());
			const database = postgresjs(sql.getConnectionUri(), { max: 3, onnotice() {} });
			owners.defer(() => database.end({ timeout: 2 }));
			await postgres.migrate({ database });
			await outbox.migrate({ database });
			await prepare(database);
			homes.set(scope, home(database));
		}

		await using ctx = context.create({ id: 'shard-relay' });
		for (const [scope, by] of [['east', 3], ['west', 9]] as const) {
			const home = homes.get(scope);
			const other = homes.get(scope === 'east' ? 'west' : 'east');
			if (!home || !other) throw new Error('Expected both owned PostgreSQL homes.');
			const actor = actors.open(NotedCounter, { store: home.store, scope, id: 'same-counter' });
			const ticket = await actor.submit({ by }, { key: 'same-request' });
			expect(await actors.step(NotedCounter, { store: home.store, scope })).toEqual({ type: 'committed', ticket });
			const localReads = home.reads(), remoteReads = other.reads();
			expect(await actor.status(ticket)).toEqual({ type: 'committed', reply: by });
			expect(home.reads() - localReads).toBe(1);
			expect(other.reads()).toBe(remoteReads);
			expect(await other.store.status(ticket)).toEqual({ type: 'missing' });
			expect(await delivery.dispatch(ctx, other.box, [other.handler])).toEqual({ accepted: 0, retried: 0 });
			expect(await delivery.dispatch(ctx, home.box, [home.handler])).toEqual({ accepted: 1, retried: 0 });
			expect(await home.database`select value from actor_effect_notes`).toEqual([{ value: by }]);
		}
	},
);

it('rejects a stale home after an offline copy and reads the original tickets at the destination', {
	timeout: 120_000,
}, async () => {
	await using owners = new AsyncDisposableStack();
	async function start() {
		const container = await new PostgreSqlContainer(Postgres).withDatabase('actor_shard').start();
		owners.defer(async () => void await container.stop());
		const database = postgresjs(container.getConnectionUri(), { max: 3, onnotice() {} });
		owners.defer(() => database.end({ timeout: 2 }));
		await postgres.migrate({ database });
		return database;
	}
	const source = await start();
	const destination = await start();
	const scope = 'shop';
	const selection = { scope, kind: Counter.kind, version: Counter.version };
	await postgres.changeRoute({ database: source }, { scope, previous: 0, revision: 1, active: true });
	const original = postgres.open({ database: source, route: { scope, revision: 1 } });
	const replacement = postgres.open({ database: destination, route: { scope, revision: 2 } });
	const counter = actors.open(Counter, { store: original, scope, id: 'one' });
	const first = await counter.submit({ by: 2 }, { key: 'first' });
	expect(await actors.step(Counter, { store: original, scope })).toEqual({ type: 'committed', ticket: first });
	const pending = await counter.submit({ by: 5 }, { key: 'second' });
	const stranded = await original.take(selection, 30_000);
	if (!stranded) throw new Error('Expected a claim from the source.');
	await expect(replacement.status(first)).rejects.toBeInstanceOf(postgres.StaleRouteError);

	await postgres.changeRoute({ database: source }, { scope, previous: 1, revision: 2, active: false });
	// The fixture owns the whole database and has no effects or repair history. Copy its actor
	// rows while authority is disabled. Expire the stranded claim without sleeping.
	const [heads] = await source`select jsonb_agg(actors) as rows from utils_actors.actors`;
	const [commands] = await source`select jsonb_agg(messages) as rows from utils_actors.messages`;
	if (!heads?.rows || !commands?.rows) throw new Error('Expected the fixture actor and commands.');
	await destination.begin(async (tx) => {
		await tx`insert into utils_actors.actors select * from jsonb_populate_recordset(
			null::utils_actors.actors, ${tx.json(heads.rows)}::jsonb)`;
		await tx`insert into utils_actors.messages select * from jsonb_populate_recordset(
			null::utils_actors.messages, ${tx.json(commands.rows)}::jsonb)`;
		await tx`update utils_actors.actors set ready = 0 where scope = ${scope}`;
	});
	await postgres.changeRoute({ database: destination }, { scope, previous: 0, revision: 2, active: true });

	await expect(original.status(first)).rejects.toBeInstanceOf(postgres.StaleRouteError);
	await expect(counter.submit({ by: 2 }, { key: 'first' })).rejects.toBeInstanceOf(postgres.StaleRouteError);
	await expect(original.finish(stranded, { state: 7, reply: 7 })).rejects.toBeInstanceOf(postgres.StaleRouteError);
	await expect(replacement.finish(stranded, { state: 7, reply: 7 })).rejects.toBeInstanceOf(postgres.StaleRouteError);
	const current = actors.open(Counter, { store: replacement, scope, id: 'one' });
	expect(await current.submit({ by: 2 }, { key: 'first' })).toEqual(first);
	expect(await current.status(first)).toEqual({ type: 'committed', reply: 2 });
	expect(await actors.step(Counter, { store: replacement, scope })).toEqual({ type: 'committed', ticket: pending });
	expect(await current.status(pending)).toEqual({ type: 'committed', reply: 7 });
});
