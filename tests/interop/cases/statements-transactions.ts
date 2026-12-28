/** Statements: writes, reads, triggers, upserts, CTEs, JSON, keysets, functions and transactions. @module */
import * as sql from '@okikio/sql/postgres';
import { fn, types } from '@okikio/sql/postgres';
import { temporal } from '@okikio/duration/temporal';
import { same } from './check.ts';
import type { CaseType } from './types.ts';

const tables = 'create tables with identity, serial and checks';
/** Cases starting with insert 5,000 rows in one statement. Keep upstream execution order. */
export const cases: readonly CaseType[] = [
	{
		name: 'insert 5,000 rows in one statement',
		after: ['values round-trip'],
		run: async ({ db, t }) => {
			const many = Array.from({ length: 5000 }, (_, i) => ({
				id: 1000 + i,
				label: `r${i}`,
				small: i,
				big: BigInt(i),
				count: i,
				ratio: i / 3,
				flag: i % 2 === 0,
				ref: null,
				data: { i },
				at: null,
			}));
			await sql.execute(db, sql.insert(t.kinds, many));
			same(
				await sql.one(
					db,
					sql.select({ c: fn.count() }).from(t.kinds).where(
						t.kinds.c.id.gte(1000),
					),
				),
				{ c: 5000 },
				'count',
			);
		},
	},
	{
		name: 'numeric, timestamp, enum and quoted names',
		after: ['create table with an enum column'],
		run: async ({ db, t }) => {
			const x = t.extras.c;
			const wall = temporal.Instant.from('2026-03-29T01:30:00.000001Z');
			const rows = [
				{
					id: 1,
					amount: '12345678901234567890.123456789',
					wall,
					mood: 'happy',
					'Mixed Case "Name"': 'quoted',
				},
				{
					id: 2,
					amount: '-0.000000001',
					wall: temporal.Instant.from('0001-01-01T00:00:00Z'),
					mood: 'sad',
					'Mixed Case "Name"': null,
				},
				{
					id: 3,
					amount: '0',
					wall: null,
					mood: 'ok',
					'Mixed Case "Name"': null,
				},
			] as const;
			await db.begin(async (transaction) => {
				await sql.execute(
					transaction,
					sql.select({ s: fn.setLocal('TimeZone', 'Europe/London') }),
				);
				await sql.execute(transaction, sql.insert(t.extras, rows));
			});
			const out = await sql.rows(
				db,
				sql.select({
					id: x.id,
					amount: x.amount,
					wall: x.wall,
					mood: x.mood,
					odd: x['Mixed Case "Name"'],
				}).from(t.extras)
					.where(x.mood.in(['happy', 'sad', 'ok'])).orderBy(x.id),
			);
			same(
				out,
				rows.map((r) => ({
					id: r.id,
					amount: r.amount,
					wall: r.wall,
					mood: r.mood,
					odd: r['Mixed Case "Name"'],
				})),
				'rows',
			);
			const hit = await sql.rows(
				db,
				sql.select({ id: x.id }).from(t.extras).where(
					x.wall.eq(wall),
					x.amount.gt('1'),
				),
			);
			same(hit.map((r) => r.id), [1], 'compare');
		},
	},
	{
		name: 'numeric NaN is stored and read back',
		// It runs after the case above, which reads every row of the table.
		after: ['create table with an enum column'],
		run: async ({ db, t }) => {
			const x = t.extras.c;
			await sql.execute(db, sql.insert(t.extras, { id: 9, amount: 'NaN', wall: null, mood: 'ok' }));
			const out = await sql.one(db, sql.select({ amount: x.amount }).from(t.extras).where(x.id.eq(9)));
			same(out, { amount: 'NaN' }, 'NaN');
		},
	},
	{
		name: 'replace a check constraint',
		after: ['insert returning identity'],
		run: async ({ db, name, t }) => {
			const n = t.nodes.c;
			for (
				const item of sql.replaceCheck(
					t.nodes,
					`${name}_label_check`,
					n.label.ne('forbidden'),
				)
			) {
				await sql.execute(db, item);
			}
			let failed = false;
			try {
				await sql.execute(
					db,
					sql.insert(t.nodes, { id: 9, parent: null, label: 'forbidden' }),
				);
			} catch {
				failed = true;
			}
			same(failed, true, 'check rejected');
		},
	},
	{
		name: 'transactions roll back and take an isolation level',
		after: [tables],
		run: async ({ db, t }) => {
			const k = t.kinds.c;
			await db.begin(async (transaction) => {
				await sql.execute(
					transaction,
					sql.insert(t.kinds, { id: 900, label: 'rolled back' }),
				);
				throw new Error('stop');
			}).catch((error: Error) => {
				if (error.message !== 'stop') throw error;
			});
			same(
				await sql.rows(
					db,
					sql.select({ id: k.id }).from(t.kinds).where(k.id.eq(900)),
				),
				[],
				'rolled back',
			);
			const setting = sql.declare(
				'current_setting',
				[types.text()],
				types.text(),
			);
			const level = await db.begin(async (transaction) => {
				await sql.execute(
					transaction,
					// `application_name` reads back as written everywhere; CockroachDB drops the unit from `statement_timeout`.
					sql.select({ v: fn.setLocal('application_name', 'interop tx') }),
				);
				const isolation = await sql.one(
					transaction,
					sql.select({ v: setting('transaction_isolation') }),
				);
				const name = await sql.one(
					transaction,
					sql.select({ v: setting('application_name') }),
				);
				return [isolation?.v, name?.v];
			}, { isolation: 'serializable' });
			same(level, ['serializable', 'interop tx'], 'isolation and set_config');
		},
	},
];
