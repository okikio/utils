import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as actors from '@okikio/workflow/actors';
import { Counter } from '../../../../tests/workflows/scenarios/actors/counter.ts';
import * as sqlite from './mod.ts';

for (const count of [1, 8]) {
	it(`settles 24 tickets in order across ${count} actors on four SQLite connections`, async () => {
		const directory = await mkdtemp(join(tmpdir(), 'actor-receipts-'));
		try {
			using peers = new DisposableStack();
			const path = join(directory, 'actors.sqlite');
			const database = peers.use(new DatabaseSync(path));
			database.exec('PRAGMA journal_mode = WAL');
			sqlite.migrate({ database });
			const stores = Array.from({ length: 4 }, () => sqlite.open({ database: peers.use(new DatabaseSync(path)) }));
			const scope = 'receipts';
			const refs = Array.from(
				{ length: count },
				(_, index) => actors.open(Counter, { store: stores[0]!, scope, id: String(index) }),
			);
			const tickets = [];
			for (let i = 0; i < 24; i++) {
				const actor = refs[i % count]!;
				const reply = Math.floor(i / count) + 1;
				const ticket = await actor.submit({ by: 1 }, { key: String(reply) });
				tickets.push({ actor, ticket, reply });
			}
			await Promise.all(stores.map(async (store) => {
				for (let turn = 0; turn < 24; turn++) {
					const result = await actors.step(Counter, { store, scope });
					if (result.type === 'idle') break;
					expect(result.type).toBe('committed');
				}
			}));
			for (const { actor, ticket, reply } of tickets) {
				expect(await actor.status(ticket)).toEqual({ type: 'committed', reply });
			}
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});
}
