import { env } from 'node:process';
import { after, before } from 'node:test';
import postgresjs from 'postgres';
import type { Sql, TransactionSql } from 'postgres';
import * as schema from '@okikio/schema';
import * as adapter from '../postgres.ts';

/** Database URL supplied by the integration environment. */
const url = env.UTILS_QUEUE_DATABASE_URL;

/** Borrowed test connection initialized by the suite. */
let database: Sql;

/** Queue namespaces to remove at teardown. */
const namespaces: string[] = [];

/** Each test owns an isolated namespace; the suite borrows one disposable database. */
function fixture(
	options: Partial<
		Pick<
			adapter.Options<ReturnType<typeof schema.string>, ReturnType<typeof schema.string>>,
			'capacity' | 'retention' | 'maximumBytes' | 'maximumWaiters'
		>
	> = {},
) {
	const namespace = 'queue-test-' + crypto.randomUUID();
	namespaces.push(namespace);
	const configuration = {
		database,
		namespace,
		contract: 'text-v1',
		input: schema.string(),
		output: schema.string(),
		pollMilliseconds: 5,
		...options,
	};
	return { namespace, configuration, first: adapter.open(configuration), second: adapter.open(configuration) };
}

/** Explicit gates let tests hold a database lock or decoder without guessing when work has started. */
function gate() {
	let release!: () => void;
	const promise = new Promise<void>((resolve) => {
		release = resolve;
	});
	return { promise, release };
}

/**
 * Observe or pause the real driver's transaction body without changing its SQL,
 * BEGIN options, COMMIT/ROLLBACK behavior, or borrowed connection ownership.
 */
function transactions(
	database: Sql,
	visit: (transaction: TransactionSql, body: (transaction: TransactionSql) => Promise<unknown>) => Promise<unknown>,
): Sql {
	return new Proxy(database, {
		get(target, key, receiver) {
			if (key !== 'begin') return Reflect.get(target, key, receiver);
			return (
				options: string | ((transaction: TransactionSql) => Promise<unknown>),
				body?: (transaction: TransactionSql) => Promise<unknown>,
			) =>
				target.begin(typeof options === 'string' ? options : '', async (transaction) => {
					return await visit(transaction, typeof options === 'function' ? options : body!);
				});
		},
	});
}

/** Wait only for a database-observable condition; a missing condition fails this regression promptly. */
async function until(read: () => Promise<boolean>): Promise<void> {
	const deadline = Date.now() + 2500;
	while (!await read()) {
		if (Date.now() >= deadline) throw new Error('Expected database condition did not appear.');
		await new Promise<void>((resolve) => setTimeout(resolve, 5));
	}
}

/** Keep a failed cancellation assertion from retaining the test's deliberately held lock forever. */
async function within<Value>(pending: Promise<Value>): Promise<Value> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			pending,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error('Owned cancellation did not settle.')), 2000);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}
/** Attach database setup and teardown to the enclosing suite. */
export function lifecycle() {
	before(async () => {
		database = postgresjs(url!, { max: 12, onnotice() {} });
		await adapter.migrate({ database });
	});

	after(async () => {
		if (database === undefined) return;
		try {
			for (const namespace of namespaces) {
				await database.unsafe('delete from utils_queue.items where namespace=$1', [namespace]);
				await database.unsafe('delete from utils_queue.policies where namespace=$1', [namespace]);
			}
		} finally {
			await database.end({ timeout: 2 });
		}
	});
}

export { database, fixture, gate, namespaces, transactions, until, url, within };
