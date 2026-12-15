/**
 * The fair claim of the PostgreSQL store. Jobs wait in leaves of a scope tree, and each claim walks the tree by stride
 * passes, so one tenant with a large backlog cannot make another tenant wait behind it. These checks also prove the
 * two rules a first fair pick often misses: going back up out of a subtree with nothing takeable, and running jobs
 * whose scope also has child scopes. The parity check compares the store's order with the in-memory scheduler of
 * `@okikio/scheduler/fair` on the same input.
 */
import { after, before, describe, it } from 'node:test';
import { expect } from '@std/expect';
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import * as fair from '@okikio/scheduler/fair';
import * as context from '@okikio/context';
import * as resource from '@okikio/capability/resource';
import { encode, fingerprint, identity } from '@okikio/workflow/execution';
import { Tree } from '../../packages/storage/workflow/postgres/pick.ts';
import { Policy, Program, ProgramLive, Work, WorkLive } from './scenarios/execution.ts';
import { Engine } from './scenarios/events.ts';

const url = process.env.UTILS_WORKFLOW_TEST_DATABASE_URL;
if (!url) throw new Error('Fairness checks require an explicit disposable PostgreSQL database.');
const sql = postgresjs(url, { max: 8, onnotice() {} });
before(async () => {
	await postgres.migrate({ database: sql });
});
after(async () => {
	await sql.end({ timeout: 2 });
});

const policy = workflow.PolicySchema.parse({
	...Policy,
	claims: { leaseMs: 60_000, renewEveryMs: 1000, recoverEveryMs: 25 },
	limits: { ...Policy.limits, pendingRoots: 10_000 },
});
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
	location?: workflow.placement.SelectionType,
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

describe('fair claim', () => {
	it('records the cost and matching attempt of every claimed job in a mixed-cost batch', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'first', 1);
		await admit(store, 'second', 1);
		await sql`update utils_workflow.jobs set cost=7 where namespace=${namespace} and leaf='band:3/second'`;
		const host = await register(store);
		const batch = await store.takeBatch(host, [identity(Work)], { limit: 2 });
		expect(batch.length).toBe(2);
		const rows = await sql`select j.cost,j.charged,a.state from utils_workflow.jobs j
			join utils_workflow.attempts a on a.namespace=j.namespace and a.job=j.id
			and a.generation=j.generation and a.sequence=j.sequence
			where j.namespace=${namespace} and j.state='claimed' order by j.cost`;
		expect([...rows]).toEqual([{ cost: 1, charged: 1, state: 'started' }, { cost: 7, charged: 7, state: 'started' }]);
	});

	it('respects every pause and charge when more than 256 leaves are ready', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		for (let index = 0; index < 257; index++) await admit(store, `tenant${index}`, 1);
		const host = await register(store);
		await sql`insert into utils_workflow.scopes (namespace, path, paused)
			select ${namespace}, 'tenant' || i, true from generate_series(0, 256) as i`;
		expect(await order(store, host, 1)).toEqual([]);

		// A truncated state read would let a charged tenant start with a pass of zero.
		await sql`update utils_workflow.scopes set paused = false where namespace = ${namespace}`;
		await sql`update utils_workflow.nodes set pass = case when path = 'band:3/tenant256' then 1 else 100 end
			where namespace = ${namespace} and path like 'band:3/tenant%'`;
		expect(await order(store, host, 1)).toEqual(['tenant256']);
	});

	it('shares only due jobs and preserves the oldest ready head in each leaf', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'old', 2);
		await admit(store, 'recent', 1);
		await admit(store, 'future', 1);
		await sql`
			update utils_workflow.jobs
			set available = case
				when leaf = 'band:3/old' then statement_timestamp() - interval '2 hours'
				when leaf = 'band:3/recent' then statement_timestamp() - interval '1 hour'
				else statement_timestamp() + interval '1 hour'
			end
			where namespace = ${namespace}
		`;
		await sql`
			update utils_workflow.jobs set available = statement_timestamp() + interval '1 hour'
			where id = (select id from utils_workflow.jobs where namespace = ${namespace}
				and leaf = 'band:3/old' order by id limit 1)
				and namespace = ${namespace}
		`;
		const host = await register(store);
		expect(await order(store, host, 3)).toEqual(['old', 'recent']);
	});

	it('starts a light tenant at once behind a heavy one', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'heavy', 300);
		await admit(store, 'light', 1);
		const host = await register(store);
		expect(await order(store, host, 2)).toContain('light');
	});

	it('shares between two departments of one tenant', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'acme/sales', 100);
		await admit(store, 'acme/eng', 1);
		await admit(store, 'zed', 100);
		const host = await register(store);
		const first = await order(store, host, 4);
		// acme and zed alternate, and inside acme the one eng job goes first or second.
		expect(first).toContain('acme/eng');
		expect(first.filter((scope) => scope === 'zed').length).toBe(2);
	});

	it('takes batches in the same fair order', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'a', 40);
		await admit(store, 'b', 40);
		const host = await register(store);
		const batch = await store.takeBatch(host, [identity(Work)], { limit: 16 });
		expect(batch.filter((job) => job.ref.scope === 'a').length).toBe(8);
		expect(batch.filter((job) => job.ref.scope === 'b').length).toBe(8);
	});

	it('goes back up out of a subtree whose jobs this host cannot take', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		// Every job of acme/blocked borrows one session with one borrow, which the first claim holds.
		const session = workflow.placement.session({ id: 's1', owner: { id: 'owner', generation: 1 }, borrows: 1 });
		await admit(store, 'acme/blocked', 30, 'blocked', session);
		await admit(store, 'zed', 30);
		const host = await register(store, 'h', 256, { id: 'owner', generation: 1 });
		const batch = await store.takeBatch(host, [identity(Work)], { limit: 8 });
		// One blocked job holds the only borrow; then acme has nothing takeable and every other pick goes to zed.
		expect(batch.filter((job) => job.ref.scope === 'acme/blocked').length).toBe(1);
		expect(batch.filter((job) => job.ref.scope === 'zed').length).toBe(7);
	});

	it('runs jobs of a scope that also has child scopes', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'acme', 20);
		await admit(store, 'acme/sales', 20);
		const host = await register(store);
		const scopes = await order(store, host, 20);
		// acme's own jobs compete with acme/sales as one more child of acme, so each gets half.
		expect(scopes.filter((scope) => scope === 'acme').length).toBe(10);
		expect(scopes.filter((scope) => scope === 'acme/sales').length).toBe(10);
	});

	it('follows scope weights', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await weigh(namespace, 'big', 3000);
		await admit(store, 'big', 60);
		await admit(store, 'small', 60);
		const host = await register(store);
		const scopes = await order(store, host, 40);
		// 3000 against 1000 is 3 to 1: 30 of 40, give or take the rounding of the integer passes.
		const big = scopes.filter((scope) => scope === 'big').length;
		expect(big).toBeGreaterThanOrEqual(29);
		expect(big).toBeLessThanOrEqual(31);
	});

	it('takes the oldest job past the age limit on every sweep pick', async () => {
		const run = async (every: number) => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({
				database: sql,
				namespace,
				notifications: false,
				fairness: { every, ageLimitMs: 0 },
			});
			// slow is older but weighs 1, so after its first job the stride order sends every pick to fast.
			await weigh(namespace, 'slow', 1);
			await weigh(namespace, 'fast', 1_000_000);
			await admit(store, 'slow', 2);
			await admit(store, 'fast', 20);
			return await order(store, await register(store), 6);
		};
		expect(await run(0)).toEqual(['slow', 'fast', 'fast', 'fast', 'fast', 'fast']);
		// With a sweep every 4th pick, pick 4 takes the oldest waiting job: slow's second.
		expect(await run(4)).toEqual(['slow', 'fast', 'fast', 'slow', 'fast', 'fast']);
	});

	it('corrects a settled charge and returns the charge of a lost claim', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'a', 4);
		const host = await register(store);
		const pass = async () => {
			const [row] = await sql<{ pass: number }[]>`
				select pass::float8 as pass from utils_workflow.nodes where namespace = ${namespace} and path = 'band:3/a'`;
			return row!.pass;
		};
		const [first] = await store.takeBatch(host, [identity(Work)], { limit: 1 });
		const charged = await pass();
		expect(charged).toBeGreaterThan(0);
		await store.complete(first!, done, 'permanent');
		// The first settle of a lane sets its average to its own held time, so the correction is 0.
		expect(await pass()).toBe(charged);
		const [second] = await store.takeBatch(host, [identity(Work)], { limit: 1 });
		expect(await pass()).toBeGreaterThan(charged);
		// Expire the claim; recovery makes the job ready again and returns its charge.
		await sql`update utils_workflow.jobs set expires = now() - interval '1 second', budget = 5,
				rules = rules || '{"recovery":"retry","retry":"transient"}'::jsonb
			where namespace = ${namespace} and id = ${second!.claim.jobId}`;
		await store.recover(10);
		expect(await pass()).toBe(charged);
	});
});

describe('parity with the in-memory scheduler', () => {
	it('subtracts paused work once when a tenant and its team are both paused', () => {
		const tenant = 'band:3/acme';
		const team = tenant + '/team';
		const leaves = [team, 'band:3/other'].map((leaf) => ({ leaf, head: 1, ready: 1 }));
		for (const order of [[tenant, team], [team, tenant]]) {
			const tree = new Tree(leaves, [], new Map());
			for (const path of order) tree.exhaust(tree.nodes.get(path)!);
			expect(tree.root.ready).toBe(1);
			expect(tree.nodes.get(team + '/.')!.ready).toBe(0);
			expect(tree.choose()?.leaf).toBe('band:3/other');
		}
	});

	it('ignores a paused team when comparing the oldest jobs of two tenants', () => {
		const leaves = ['acme/held', 'other', 'acme/open'].map((scope, head) => ({
			leaf: 'band:3/' + scope,
			head,
			ready: 1,
		}));
		const tree = new Tree(leaves, [], new Map());
		tree.exhaust(tree.nodes.get('band:3/acme/held')!);
		expect(tree.choose()?.leaf).toBe('band:3/other');
	});

	it('breaks equal pass and age ties by path regardless of row order', () => {
		const scopes = ['alpha', 'beta', 'gamma'];
		const expected = scopes.map((scope) => ['band:3', scope])
			.sort((a, b) => fair.hash(a) - fair.hash(b))
			.map((path) => path.join('/'));
		const leaves = expected.map((leaf) => ({ leaf, head: 1, ready: 1 }));
		for (const input of [leaves, leaves.toReversed()]) {
			const tree = new Tree(input, [], new Map());
			for (const leaf of expected) {
				const node = tree.choose()!;
				expect(node.leaf).toBe(leaf);
				tree.charge(node, 1);
			}
			expect(tree.choose()).toBeUndefined();
		}
	});

	it('levels and charges a wide scope without spreading every child into one call', () => {
		const count = 150_000;
		const leaves = Array.from({ length: count }, (_, index) => ({
			leaf: `band:3/acme/${index}`,
			ready: 1,
			head: index,
		}));
		const tree = new Tree(leaves, [], new Map());
		tree.level();
		const first = tree.choose()!;
		expect(first.leaf).toBe('band:3/acme/0');
		tree.charge(first, 1);
		expect(tree.root.ready).toBe(count - 1);
		expect(tree.root.head).toBe(1);
		expect(tree.choose()?.leaf).toBe('band:3/acme/1');
	});

	it('picks the same order on the same input', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		const scopes = ['acme', 'acme/sales', 'acme/sales/emea', 'acme/eng', 'zed', 'zed/x', 'beta'];
		const weights: Record<string, number> = { acme: 2000, 'acme/eng': 500, zed: 1000, beta: 3000 };
		const memory = fair.create<string>({ capacity: { slot: fair.Scale }, sweep: { every: 0 } });
		for (const [scope, weight] of Object.entries(weights)) {
			await weigh(namespace, scope, weight);
			memory.configure(scope, { weight });
		}
		// A fixed pseudo-random arrival order, so a failure is easy to reproduce.
		let seed = 7;
		const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
		const arrivals: string[] = [];
		for (let index = 0; index < 90; index++) arrivals.push(scopes[Math.floor(random() * scopes.length)]!);
		for (const [index, scope] of arrivals.entries()) {
			await admit(store, scope, 1, `j${index}`);
			memory.add({ id: `j${index}`, scope, value: scope });
		}
		const host = await register(store);
		const stored = await order(store, host, 90);
		const expected = memory.take({}, 90).map((lease) => lease.item.value);
		expect(stored).toEqual(expected);
	});
});

describe('fair activations', () => {
	/** Admit `count` workflow runs under `scope`. */
	async function runs(store: postgres.Store, scope: string, count: number, priority?: 1 | 2 | 3 | 4 | 5) {
		for (let index = 0; index < count; index++) {
			await store.accept({
				definition: identity(Program),
				input: encode({ mode: 'timer' }, 1024),
				policy,
				scope,
				key: `${scope}#${index}`,
				...(priority === undefined ? {} : { priority }),
			});
		}
	}

	async function activations(store: postgres.Store, count: number): Promise<string[]> {
		const host = await store.register('w', [identity(Program)], Engine.id, { activations: 64, activities: 1 }, 60_000);
		const scopes: string[] = [];
		for (let index = 0; index < count; index++) {
			const activation = await store.activate(host, [identity(Program)]);
			if (activation === undefined) break;
			scopes.push(activation.ref.scope);
		}
		return scopes;
	}

	it('activates a light tenant at once behind a heavy one', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await runs(store, 'heavy', 30);
		await runs(store, 'light', 1);
		expect(await activations(store, 2)).toContain('light');
	});

	it('shares activations by scope weight', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await weigh(namespace, 'big', 2000);
		await runs(store, 'big', 20);
		await runs(store, 'small', 20);
		const scopes = await activations(store, 15);
		expect(scopes.filter((scope) => scope === 'big').length).toBe(10);
	});

	it('activates band 1 before band 5 by weight', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		// A grant lets this scope use band 1; the default top band of 3 would lower it.
		await sql`insert into utils_workflow.scopes (namespace, path, top_band) values (${namespace}, 'urgent', 1)`;
		await runs(store, 'later', 10, 5);
		await runs(store, 'urgent', 10, 1);
		const scopes = await activations(store, 10);
		expect(scopes.filter((scope) => scope === 'urgent').length).toBeGreaterThanOrEqual(9);
	});
});

describe('accepted policy routing', () => {
	// The same id and version can still describe different limits. Match the complete policy.
	const changed = workflow.PolicySchema.parse({ ...policy, limits: { ...policy.limits, pendingRoots: 999 } });
	const definitions = [identity(Program), identity(Work)];
	const capacity = { activations: 1, activities: 2 };

	it('leaves work for a late compatible worker while a different policy makes progress', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		const original = workflow.client({ store, policy });
		const other = workflow.client({ store, policy: changed });
		const run = await original.trigger(Program, { mode: 'parallel' }, { scope: 'old', key: 'run' });
		const job = await original.trigger(Work, { value: 7 }, { scope: 'old', key: 'job' });
		const canary = await other.trigger(Program, { mode: 'parallel' }, { scope: 'new', key: 'run' });
		await using ctx = context.create({ id: 'policies' });
		await using resources = resource.create(resource.implementations(), { ctx, host: {} });
		const start = (hostId: string, policies: workflow.PolicyType[]) =>
			workflow.serve({
				store,
				resources,
				engine: Engine,
				workflows: [ProgramLive],
				activities: [WorkLive],
				policies,
				hostId,
				shutdown: new AbortController().signal,
				pollIntervalMs: 20,
				capacity: { ...capacity, finalizers: 1, control: 1 },
			});
		await using _newer = await start('new', [changed]);
		const wait = { signal: AbortSignal.timeout(10_000), intervalMs: 20 };
		expect(await other.wait(Program, canary, wait)).toEqual([1, 2]);
		expect((await original.get(Program, run)).state).toBe('ready');
		const inspector = postgres.inspector({ database: sql, namespace });
		const pending = (await inspector.inspect(job)).jobs[0]!;
		expect(pending.state).toBe('ready');
		const explanation = await inspector.explain(job, pending.id);
		expect(explanation.checks.find((check) => check.check === 'lane')?.passed).toBe(false);
		await using _compatible = await start('compatible', [changed, policy]);
		expect(await original.wait(Work, job, wait)).toBe(7);
		expect(await original.wait(Program, run, wait)).toEqual([1, 2]);
	});

	it('skips older jobs in the same queue and sleeps when only other policies have work', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({
			database: sql,
			namespace,
			notifications: false,
			fairness: { every: 1, ageLimitMs: 0 },
		});
		const original = workflow.client({ store, policy });
		const other = workflow.client({ store, policy: changed });
		const ref = await original.trigger(Work, { value: 1 }, { scope: 'tenant', key: 'first' });
		await original.trigger(Program, { mode: 'parallel' }, { scope: 'tenant', key: 'waiting' });
		const hashes = [await fingerprint(changed)];
		const host = await store.register('new', definitions, Engine.id, capacity, 60_000, { policyHashes: hashes });
		const next = (policyHashes: string[]) =>
			store.next!({ workflows: [identity(Program)], activities: [identity(Work)], finalizers: [], policyHashes });
		expect(await next(hashes)).toBeUndefined();
		expect(await next([])).toBeUndefined();
		const inspector = postgres.inspector({ database: sql, namespace });
		const job = (await inspector.inspect(ref)).jobs[0]!.id;
		const lane = async () => (await inspector.explain(ref, job)).checks.find((entry) => entry.check === 'lane')!.passed;
		expect(await lane()).toBe(false);
		const second = await other.trigger(Work, { value: 2 }, { scope: 'tenant', key: 'second' });
		expect(await next(hashes)).toBe(0);
		const batch = await store.takeBatch(host, [identity(Work)], { limit: 2, wait: false });
		expect(batch.map((item) => item.ref.id)).toEqual([second.id]);
		// A root activity gets its admission fingerprint directly from the accepted run.
		const [accepted] = await sql`select fingerprint from utils_workflow.runs
			where namespace = ${namespace} and id = ${second.id}`;
		expect(batch[0]!.fingerprint).toBe(accepted!.fingerprint);
		await store.register('both', definitions, Engine.id, capacity, 60_000, {
			policyHashes: [...hashes, await fingerprint(policy)],
		});
		expect(await lane()).toBe(true);
	});

	it('replaces the policy set on restart without spending an attempt on an incompatible job', async () => {
		await using store = postgres.open({
			database: sql,
			namespace: crypto.randomUUID(),
			notifications: false,
			fairness: { every: 1, ageLimitMs: 0 },
		});
		const client = workflow.client({ store, policy });
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'tenant', key: 'job' });
		const register = (policyHashes: string[]) =>
			store.register('worker', definitions, Engine.id, capacity, 60_000, { policyHashes });
		const old = await register([await fingerprint(policy)]);
		const replacement = await register([await fingerprint(changed)]);
		await expect(store.take(old, [identity(Work)])).rejects.toMatchObject({ code: 'stale_claim' });
		expect(await store.take(replacement, [identity(Work)])).toBeUndefined();
		expect(await store.takeBatch(replacement, [identity(Work)], { limit: 2, wait: false })).toEqual([]);
		const empty = await register([]);
		expect(await store.take(empty, [identity(Work)])).toBeUndefined();
		const restored = await register([await fingerprint(policy)]);
		const job = await store.take(restored, [identity(Work)]);
		expect(job?.ref.id).toBe(ref.id);
		expect(job?.claim.sequence).toBe(1);
	});
});
