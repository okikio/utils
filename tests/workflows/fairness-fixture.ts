import { env } from 'node:process';
import { after, before } from 'node:test';
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { placement } from '@okikio/workflow';
import { encode, identity } from '@okikio/workflow/execution';
import { Policy, Work } from './scenarios/execution.ts';
import { Engine } from './scenarios/events.ts';

const url = env.UTILS_WORKFLOW_TEST_DATABASE_URL;

if (!url) throw new Error('Fairness checks require an explicit disposable PostgreSQL database.');

/** Connection shared by the suite after database setup. */
const sql = postgresjs(url, { max: 8, onnotice() {} });

before(async () => {
	await postgres.migrate({ database: sql });
});

after(async () => {
	await sql.end({ timeout: 2 });
});

/** Execution limits shared across the database scenarios. */
const policy = workflow.PolicySchema.parse({
	...Policy,
	claims: { leaseMs: 60_000, renewEveryMs: 1000, recoverEveryMs: 25 },
	limits: { ...Policy.limits, pendingRoots: 10_000 },
});

/** Completed outcome used to release a claimed slot. */
const done = { type: 'success' as const, value: encode(1, 1024) };

/** A store view with the age sweep off, so only the stride order decides. */
function open(namespace: string, every = 0) {
	return postgres.open({ database: sql, namespace, notifications: false, fairness: { every } });
}

/** Admit `count` root activities under `scope`, keys `<prefix><index>`. */
async function admit(
	store: postgres.Store,
	scope: string,
	count: number,
	prefix = scope,
	location?: placement.SelectionType,
): Promise<void> {
	for (let index = 0; index < count; index++) {
		await store.accept({
			definition: identity(Work),
			input: encode({ value: index }, 1024),
			policy,
			scope,
			key: `${prefix}#${index}`,
			...(location === undefined ? {} : { location }),
		});
	}
}

/** Register the worker used to claim jobs from this store. */
async function register(store: postgres.Store, id = 'h', activities = 256, compute?: workflow.ComputeType) {
	return await store.register(id, [identity(Work)], Engine.id, { activations: 1, activities }, 60_000, {
		...(compute === undefined ? {} : { compute }),
	});
}

/** Claim one job at a time, `count` times, and return the scope of each. */
async function order(store: postgres.Store, host: workflow.HostType, count: number): Promise<string[]> {
	const scopes: string[] = [];
	for (let index = 0; index < count; index++) {
		const [job] = await store.takeBatch(host, [identity(Work)], { limit: 1 });
		if (job === undefined) break;
		scopes.push(job.ref.scope);
	}
	return scopes;
}

/** Give one scope a weight, the way an operator policy row does. */
async function weigh(namespace: string, scope: string, weight: number): Promise<void> {
	await sql`
		insert into utils_workflow.scopes (namespace, path, weight) values (${namespace}, ${scope}, ${weight})
		on conflict (namespace, path) do update set weight = excluded.weight`;
}
export { admit, done, open, order, policy, register, sql, weigh };
