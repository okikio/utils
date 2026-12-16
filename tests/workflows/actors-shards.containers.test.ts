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
