/**
 * A statement that follows a row to another one searches it by its whole key, also when PostgreSQL knows nothing about
 * the namespace yet. A new tenant can queue thousands of jobs before the next ANALYZE. With old statistics PostgreSQL
 * expects one row in that namespace, reads all of them for every job, and a claim reaches the statement timeout.
 */
import { databaseUrl } from './fixtures/database.ts';
import { after, before, describe, it } from 'node:test';
import { expect } from '@std/expect';
import postgres from 'postgres';
import * as sql from '@okikio/sql/postgres';
import * as store from '@okikio/storage/workflow/postgres';
import { history, jobs, maintenance } from '../../packages/storage/workflow/postgres/statements/mod.ts';

const url = databaseUrl();
const client = postgres(url, { max: 1, onnotice() {} });
before(async () => {
	await store.migrate({ database: client });
});
after(async () => {
	await client.end({ timeout: 2 });
});

/** Save `count` runs with one ready job and one attempt each, all in one leaf. */
async function fill(transaction: postgres.TransactionSql, namespace: string, count: number): Promise<void> {
	await transaction`insert into utils_workflow.runs
		(namespace, id, scope, key, kind, definition, version, input, fingerprint, policy, policyhash, state, family, reservation)
		select ${namespace}, gen_random_uuid(), 'one', n::text, 'activity', 'd', '1', '0', 'f', '{}', 'p', 'waiting',
			gen_random_uuid(), '{}'
		from generate_series(1, ${count}::int) n`;
	await transaction`insert into utils_workflow.jobs (namespace, id, run, path, definition, input, rules, budget, state,
		available, leaf, lane, policyhash)
		select namespace, gen_random_uuid(), id, '0', '{"id":"d"}', '0', '{}', 1, 'ready', now(), 'band:3/one',
			'activity:d@1', 'p'
		from utils_workflow.runs where namespace = ${namespace}`;
	await transaction`insert into utils_workflow.attempts (namespace, job, generation, sequence, state)
		select namespace, id, 1, 1, 'started' from utils_workflow.jobs where namespace = ${namespace}`;
}

const id = '00000000-0000-0000-0000-000000000001';
const claim = { definitions: [{ id: 'd' }], lineage: [], affinity: {}, leaf: 'band:3/one', lanes: ['activity:d@1'] };
const cases: Record<string, sql.Statement<unknown>> = {
	'the claim of a waiting worker': jobs.candidates('new', { ...claim, limit: 16 }),
	'the claim of a nonblocking worker': jobs.candidates('new', { ...claim, limit: 16, wait: false }),
	'lost claims': jobs.lostClaims('new', 32),
	'the attempts of a finished run': jobs.revokeAttempts('new', id, { ordinary: true }),
	'the attempts of a cancelled run': jobs.cancelAttempts('new', id, {}),
	'the next deadline': maintenance.next('new'),
	'runs to wake': history.wakeable('new', 32),
};

describe('plans for a namespace without statistics', () => {
	for (const [name, statement] of Object.entries(cases)) {
		it(`joins by the whole key: ${name}`, async () => {
			const undo = new Error('undo');
			let plan = '';
			// The transaction leaves no rows and no statistics behind.
			await client.begin(async (transaction) => {
				await fill(transaction, 'known', 2000);
				await transaction`analyze utils_workflow.runs`;
				await transaction`analyze utils_workflow.jobs`;
				await transaction`analyze utils_workflow.attempts`;
				await fill(transaction, 'new', 500);
				const query = sql.toQuery(statement);
				const lines = await transaction.unsafe<{ 'QUERY PLAN': string }[]>(
					`explain ${query.text}`,
					query.values as never[],
				);
				plan = lines.map((line) => line['QUERY PLAN']).join('\n');
				throw undo;
			}).catch((error) => {
				if (error !== undo) throw error;
			});
			// An ID in a join filter means that PostgreSQL read more rows than it needed and compared them one by one.
			expect(plan).not.toMatch(/Join Filter: .*\b(id|run|job|child) = /);
		});
	}
});
