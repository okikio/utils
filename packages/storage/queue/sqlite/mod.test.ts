import { describe } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import type { Database } from './mod.ts';
import { cases } from './fixtures/suite.ts';

/** Answer later, as Cloudflare D1 and other remote hosts do. Other work can run before each statement. */
function remote(database: DatabaseSync): Database {
	const later = () => new Promise<void>((resolve) => setTimeout(resolve));
	return {
		prepare(sql) {
			if (/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT)/iu.test(sql)) throw new Error('This host has no transactions.');
			return {
				async all(...parameters) {
					await later();
					return database.prepare(sql).all(...parameters);
				},
				async run(...parameters) {
					await later();
					database.prepare(sql).run(...parameters);
				},
			};
		},
	};
}

describe('SQLite queue on a connection that answers at once', () => {
	cases(() => {
		const database = new DatabaseSync(':memory:');
		return { database, close: () => database.close() };
	});
});

describe('SQLite queue on a connection that answers later and has no transactions', () => {
	cases(() => {
		const database = new DatabaseSync(':memory:');
		return { database: remote(database), close: () => database.close() };
	});
});
