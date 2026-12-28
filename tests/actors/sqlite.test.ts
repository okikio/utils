import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as sqlite from '@okikio/storage/actors/sqlite';
import { checkQueue, checkRetention } from '#fixtures/actors/contract.ts';
import { revisionOne } from '#fixtures/actors/sqlite-revision-one.ts';

it('matches the shared work-queue model on SQLite', async () => {
	using database = new DatabaseSync(':memory:');
	sqlite.migrate({ database });
	await checkQueue(sqlite.open({ database }));
});

it('upgrades the original SQLite schema and preserves old tickets beyond 4096 commands', async () => {
	using database = new DatabaseSync(':memory:');
	database.exec('PRAGMA foreign_keys = ON');
	database.exec(revisionOne);
	const store = sqlite.open({ database });
	// The fixture commits an old receipt before migration and checks it after compaction and upgrade.
	await checkRetention(store, ({ scope }) => {
		sqlite.migrate({ database });
		sqlite.migrate({ database });
		database.prepare('UPDATE utils_actor_states SET head = 4096, next = 4096 WHERE scope = ?').run(scope);
	});
	expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
