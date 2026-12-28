/** PostgreSQL proves that compiled statements parse, plan, run and round-trip every value type the same way. */
import { env } from 'node:process';
import { after, before, describe, it } from 'node:test';
import { expect } from '@std/expect';
import postgres from 'postgres';
import { temporal } from '@okikio/duration/temporal';
import * as sql from '@okikio/sql/postgres';
import { fn, types } from '@okikio/sql/postgres';
import { database as bind, executor } from '@okikio/sql/postgres/postgresjs';

const url = env.UTILS_WORKFLOW_TEST_DATABASE_URL;
if (!url) throw new Error('SQL checks require a disposable PostgreSQL database.');
const client = postgres(url, { max: 2, onnotice() {} });
const db = bind(client);

const space = sql.schema('utils_sql_test');
const notes = space.table('notes', {
	id: sql.column(types.uuid).default(fn.randomUuid()),
	title: sql.column(types.text()),
	state: sql.column(types.text(['open', 'done'])).default('open'),
	body: sql.column(types.jsonb()),
	seen: sql.column(types.timestamptz).nullable(),
	rank: sql.column(types.integer).default(0),
	weight: sql.column(types.double).default(0),
	flag: sql.column(types.boolean).default(false),
	sequence: sql.column(types.bigint).identity(),
}, (c) => ({
	primaryKey: [c.id],
	unique: [[c.title]],
	checks: [c.rank.gte(0), c.state.in(['open', 'done'])],
	indexes: [{ name: 'notes_open', on: [c.rank.desc(), c.sequence], where: c.state.eq('open') }],
}));
const n = notes.c;
const lock = sql.declare('pg_advisory_xact_lock', [types.bigint], types.empty);
const hash = sql.declare('hashtextextended', [types.text(), types.bigint], types.bigint);

before(async () => {
	await client`drop schema if exists utils_sql_test cascade`;
	await sql.execute(db, sql.createSchema('utils_sql_test'));
	for (const statement of sql.tableStatements(notes)) await sql.execute(db, statement);
});
after(async () => {
	await client`drop schema if exists utils_sql_test cascade`;
	await client.end({ timeout: 2 });
});

describe('typed statements on PostgreSQL', () => {
	it('round-trips JSON null, a JSON string, times, bigint and the defaults', async () => {
		const at = temporal.Instant.fromEpochMilliseconds(1_700_000_000_123);
		const inserted = await sql.rows(
			db,
			sql.insert(notes, [
				{ title: 'null', body: null },
				{ title: 'string', body: 'plain', seen: at, weight: 0.5, flag: true },
			]).returning({
				title: n.title,
				body: n.body,
				seen: n.seen,
				state: n.state,
				sequence: n.sequence,
				weight: n.weight,
				flag: n.flag,
			}),
		);
		expect(inserted).toEqual([
			{ title: 'null', body: null, seen: null, state: 'open', sequence: 1n, weight: 0, flag: false },
			{ title: 'string', body: 'plain', seen: at, state: 'open', sequence: 2n, weight: 0.5, flag: true },
		]);
		const stored = await client`select jsonb_typeof(body) as kind from utils_sql_test.notes order by sequence`;
		expect(stored.map((row) => row.kind)).toEqual(['null', 'string']);
	});

	it('locks, conflicts, updates with SQL time and keyset-pages in byte order', async () => {
		await db.begin(async (transaction) => {
			expect(await sql.one(transaction, sql.select({ locked: lock(hash('notes', 0n)) }))).toEqual({
				locked: undefined,
			});
			const skipped = await sql.rows(
				transaction,
				sql.insert(notes, { title: 'null', body: 1 }).onConflict({ target: [n.title], action: 'nothing' }).returning({
					id: n.id,
				}),
			);
			expect(skipped).toEqual([]);
			await sql.execute(
				transaction,
				sql.update(notes, { state: 'done', seen: sql.later(fn.clockTimestamp(), 1000), rank: sql.add(n.rank, 2) })
					.where(n.title.eq('null')),
			);
		});
		const page = await sql.rows(
			db,
			sql.select({ title: n.title, rank: n.rank }).from(notes).where(sql.row(sql.collate(n.title, 'C')).gt(['A']))
				.orderBy(
					sql.collate(n.title, 'C'),
				),
		);
		expect(page).toEqual([{ title: 'null', rank: 2 }, { title: 'string', rank: 0 }]);
		const counted = await sql.one(db, sql.select({ open: fn.count() }).from(notes).where(n.state.eq('open')));
		expect(counted).toEqual({ open: 1 });
	});

	it('PostgreSQL describes every statement in a catalog with the declared columns', async () => {
		const catalog: sql.CatalogType = {
			lock: sql.select({ locked: lock(hash('notes', 0n)) }),
			page: sql.select({ title: n.title, seen: n.seen }).from(notes).where(n.state.in(['open'])).limit(5).for({
				skipLocked: true,
			}),
			insert: sql.insert(notes, { title: 't', body: {} }).returning({ id: n.id }),
			update: sql.update(notes, { flag: true }).where(n.id.eq('00000000-0000-0000-0000-000000000000')),
			remove: sql.remove(notes).where(n.state.eq('done')).returning({ sequence: n.sequence }),
			wrong: sql.select({ title: n.title }).from(notes).where(n.rank.eq(1)),
		};
		const problems = await sql.describe(catalog, async (text) => {
			const found = await client.unsafe(text).describe();
			return { parameters: found.types.length, columns: found.columns.map((column) => column.name) };
		});
		expect(problems).toEqual([]);
		const broken = space.table('notes', { titel: sql.column(types.text()) });
		const failed = await sql.describe({ broken: sql.select({ titel: broken.c.titel }).from(broken) }, async (text) => {
			const found = await client.unsafe(text).describe();
			return { parameters: found.types.length, columns: found.columns.map((column) => column.name) };
		});
		expect(failed.map((item) => item.name)).toEqual(['broken']);
	});

	it('runs through a text-only client too', async () => {
		const textOnly: sql.Executor = { run: async (query) => await client.unsafe(query.text, query.values as never[]) };
		expect(
			await sql.rows(textOnly, sql.select({ title: n.title, body: n.body }).from(notes).where(n.title.eq('string'))),
		)
			.toEqual([{ title: 'string', body: 'plain' }]);
		await sql.execute(executor(client), sql.remove(notes).where(n.title.eq('nothing')));
	});

	it('round-trips the edge values the client matrix found, under an unusual session', async () => {
		const edges = space.table('Edge Values', {
			id: sql.column(types.integer),
			small: sql.column(types.integer),
			ratio: sql.column(types.double),
			amount: sql.column(types.numeric),
			at: sql.column(types.timestamptz),
			wall: sql.column(types.timestamp),
			'Mixed "Name"': sql.column(types.text()),
		});
		await sql.execute(db, sql.createTable(edges));
		const rows = [
			{
				id: 1,
				small: -2147483648,
				ratio: -0,
				amount: '-12345678901234567890.000000001',
				at: '0002-06-01T00:00:00.5Z BC',
				wall: '9999-12-31T23:59:59.999999Z',
				odd: 'é 漢字 🙂',
			},
			{
				id: 2,
				small: 2147483647,
				ratio: Number.NaN,
				amount: 'NaN',
				at: '+010000-01-01T00:00:00Z',
				wall: '2026-03-29T01:30:00Z',
				odd: '\'"\\$1 ? :x',
			},
			{
				id: 3,
				small: 0,
				ratio: Number.NEGATIVE_INFINITY,
				amount: '0',
				at: '1969-12-31T23:59:59.999999Z',
				wall: '0001-01-01T00:00:00Z',
				odd: '',
			},
		].map((row) => ({
			id: row.id,
			small: row.small,
			ratio: row.ratio,
			amount: row.amount,
			at: row.at.endsWith(' BC') ? temporal.Instant.from('-000001-06-01T00:00:00.5Z') : temporal.Instant.from(row.at),
			wall: temporal.Instant.from(row.wall),
			'Mixed "Name"': row.odd,
		}));
		const e = edges.c;
		const back = await db.begin(async (transaction) => {
			for (
				const [name, value] of [['TimeZone', 'Pacific/Chatham'], ['DateStyle', 'SQL, DMY'], ['extra_float_digits', '3']]
			) {
				await sql.execute(transaction, sql.select({ s: fn.setLocal(name!, value!) }));
			}
			await sql.execute(transaction, sql.insert(edges, rows));
			return await sql.rows(
				transaction,
				sql.select({
					id: e.id,
					small: e.small,
					ratio: e.ratio,
					amount: e.amount,
					at: e.at,
					wall: e.wall,
					odd: e['Mixed "Name"'],
				}).from(edges).orderBy(e.id),
			);
		});
		expect(back.map((row) => ({ ...row, at: row.at.toString(), wall: row.wall.toString() }))).toEqual(
			rows.map((row) => ({
				id: row.id,
				small: row.small,
				ratio: row.ratio,
				amount: row.amount,
				at: row.at.toString(),
				wall: row.wall.toString(),
				odd: row['Mixed "Name"'],
			})),
		);
		expect(Object.is(back[0]!.ratio, -0)).toBe(true);
		// A `timestamp` column holds the UTC wall clock, whatever the writing session's time zone.
		const [wall] = await client`select wall::text as text from utils_sql_test."Edge Values" where id = 2`;
		expect(wall?.text).toBe('2026-03-29 01:30:00');
		await expect(sql.execute(db, sql.insert(edges, Array.from({ length: 14_000 }, () => rows[0]!)))).rejects.toThrow(
			'at most 65535',
		);
	});
});

describe('default-only rows on PostgreSQL', () => {
	it('inserts the requested rows for identity, generated and zero-column tables', async () => {
		await client`create table utils_sql_test.defaults (id bigint generated always as identity primary key)`;
		await client`create table utils_sql_test.computed (value integer generated always as (42) stored)`;
		await client`create table utils_sql_test.empty ()`;
		const identity = space.table('defaults', { id: sql.column(types.bigint).identity() });
		const computed = space.table('computed', { value: sql.column(types.integer).computed() });
		const empty = space.table('empty', {});
		expect(await sql.rows(db, sql.insert(identity, {}).returning(identity.c))).toHaveLength(1);
		expect(await sql.rows(db, sql.insert(identity, [{}, {}]).onConflict({ action: 'nothing' }).returning(identity.c)))
			.toHaveLength(2);
		expect(await sql.rows(db, sql.insert(computed, [{}, {}]).returning(computed.c))).toEqual([{ value: 42 }, {
			value: 42,
		}]);
		await sql.execute(db, sql.insert(empty, [{}, {}]));
		expect((await client`select count(*)::integer as total from utils_sql_test.empty`)[0]!.total).toBe(2);
	});
});
