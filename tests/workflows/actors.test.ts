/** Exercise public turns, real database authority and actual process replacement. */
import { fork } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { expect } from '@std/expect';
import postgresjs from 'postgres';
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';
import * as placement from '@okikio/workflow/actors/placement';
import * as postgres from '@okikio/storage/actors/postgres';
import type { BeginOptions, Executor } from '@okikio/sql/postgres';
import { toDatabase } from '@okikio/sql/postgres/postgresjs';
import { checkQueue, checkRetention } from '#fixtures/actors/contract.ts';
import { AlarmCounter, Counter } from './scenarios/actors/counter.ts';

const url = process.env.UTILS_TEST_DATABASE_URL;
if (!url) throw new Error('Actor tests require an explicit disposable PostgreSQL database.');
const database = postgresjs(url, { max: 4, onnotice() {} });
const other = postgresjs(url, { max: 4, onnotice() {} });
const store = postgres.open({ database });
const peer = postgres.open({ database: other });

before(async () => {
	await Promise.all([postgres.migrate({ database }), postgres.migrate({ database: other })]);
});
after(async () => {
	await Promise.all([database.end({ timeout: 2 }), other.end({ timeout: 2 })]);
});

function fixture() {
	const scope = 'actors-test-' + crypto.randomUUID();
	return {
		scope,
		a: actors.open(Counter, { store, scope, id: 'a' }),
		b: actors.open(Counter, { store: peer, scope, id: 'b' }),
	};
}

/** Expire the fixture's lease in database time without sleeping or changing the production lease policy. */
async function expire(scope: string, id: string) {
	await database`update utils_actors.actors set ready = 0 where scope = ${scope} and kind = 'counter' and id = ${id}`;
}

/** Kill the child only after it confirms that the requested database boundary was reached. */
async function crash(
	scope: string,
	boundary: 'claimed' | 'committed',
	kind = Counter.kind,
	whileHeld?: () => Promise<void>,
	revision?: number,
) {
	const child = fork(fileURLToPath(new URL('./scenarios/actors/child.ts', import.meta.url)), [
		scope,
		boundary,
		kind,
		...(revision === undefined ? [] : [String(revision)]),
	], {
		stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
		env: { ...process.env, UTILS_ACTOR_TEST_DATABASE_URL: url },
	});
	const exited = once(child, 'exit');
	let diagnostic = '';
	child.stderr?.setEncoding('utf8').on('data', (chunk: string) => diagnostic = (diagnostic + chunk).slice(-8192));
	try {
		const [received] = await Promise.race([
			once(child, 'message', { signal: AbortSignal.timeout(10_000) }),
			exited.then(() => {
				throw new Error('Actor worker exited before the barrier. ' + diagnostic);
			}),
		]);
		expect(received).toBe(boundary);
		await whileHeld?.();
	} finally {
		child.kill('SIGKILL');
		await exited;
	}
}

describe('durable actors on PostgreSQL', () => {
	it('shares starts between parent tenants regardless of their number of queues', async () => {
		const prefix = 'actor-share-' + crypto.randomUUID();
		const lanes = [
			{ scope: prefix + '-a', tenant: ['acme', 'a'] },
			{ scope: prefix + '-b', tenant: ['acme', 'b'] },
			{ scope: prefix + '-c', tenant: ['acme', 'c'] },
			{ scope: prefix + '-d', tenant: ['zenith', 'd'] },
		];
		const worker = placement.create(Counter, {
			lanes: lanes.map((lane) => ({ ...lane, resolve: () => store })),
		});
		const picks = new Map<string, number>();
		for (let index = 0; index < 48; index++) {
			const result = await worker.step();
			if (!result) throw new Error('Expected a pick from a runnable lane.');
			picks.set(result.scope, (picks.get(result.scope) ?? 0) + 1);
		}
		const zenith = picks.get(prefix + '-d') ?? 0;
		expect(picks.size).toBe(4);
		// Both parent tenants get half the starts, even though Acme has three queues.
		expect(zenith).toBeGreaterThanOrEqual(22);
		expect(zenith).toBeLessThanOrEqual(26);
	});

	it('gives a quiet tenant a turn under continuous load and replaces a worker holding a routed claim', async () => {
		const scope = 'actor-route-' + crypto.randomUUID();
		const hotScope = scope + '-hot';
		const quietScope = scope + '-quiet';
		for (const scope of [hotScope, quietScope]) {
			await postgres.changeRoute({ database }, { scope, previous: 0, revision: 1, active: true });
		}
		const old = (scope: string) => postgres.open({ database, route: { scope, revision: 1 } });
		const a = actors.open(Counter, { scope: hotScope, id: 'a', store: old(hotScope) });
		const b = actors.open(Counter, { scope: quietScope, id: 'a', store: old(quietScope) });
		const hot = await a.submit({ by: 1 }, { key: 'first' });
		const quiet = await b.submit({ by: 40 }, { key: 'first' });
		for (let n = 0; n < 8; n++) await a.submit({ by: 1 }, { key: 'backlog-' + n });
		await crash(hotScope, 'claimed', Counter.kind, async () => {
			expect(await old(hotScope).take({ scope: hotScope, kind: Counter.kind, version: Counter.version }, 100))
				.toBeUndefined();
		}, 1);
		await postgres.changeRoute({ database }, { scope: hotScope, previous: 1, revision: 2, active: true });
		await expect(a.status(hot)).rejects.toBeInstanceOf(postgres.StaleRouteError);
		await expect(a.submit({ by: 1 }, { key: 'stale' })).rejects.toBeInstanceOf(postgres.StaleRouteError);
		await expire(hotScope, 'a');

		const current = postgres.open({ database: other, route: { scope: hotScope, revision: 2 } });
		const sender = actors.open(Counter, { scope: hotScope, id: 'a', store: current });
		const worker = placement.create(Counter, {
			lanes: [
				{ scope: hotScope, tenant: ['acme', 'budget', 'imports'], resolve: () => current },
				{ scope: quietScope, tenant: ['acme', 'support'], resolve: old },
			],
			policies: [{ tenant: ['acme', 'budget'], weight: 2000 }],
		});
		const picked = [];
		for (let n = 0; n < 8; n++) {
			await sender.submit({ by: 1 }, { key: 'traffic-' + n });
			picked.push(await worker.step());
		}
		expect(picked).toContainEqual({ scope: hotScope, turn: { type: 'committed', ticket: hot } });
		expect(picked.slice(0, 4)).toContainEqual({ scope: quietScope, turn: { type: 'committed', ticket: quiet } });
		expect(await b.status(quiet)).toEqual({ type: 'committed', reply: 40 });
		expect(await sender.status(hot)).toEqual({ type: 'committed', reply: 1 });
		const [head] =
			await database`select generation::integer as generation from utils_actors.actors where scope = ${hotScope}`;
		expect(head?.generation).toBeGreaterThan(1);
	});

	it('rejects stale admissions, live claims, and attempts to bypass the fence', async () => {
		const { scope } = fixture();
		const first = { scope, revision: 1 };
		await postgres.changeRoute({ database }, { ...first, previous: 0, active: true });
		const store = postgres.open({ database, route: first });
		const actor = actors.open(Counter, { store, scope, id: 'a' });
		const ticket = await actor.submit({ by: 3 }, { key: 'same' });
		const selection = { scope, kind: Counter.kind, version: Counter.version };
		const claim = await store.take(selection, 30_000);
		if (!claim) throw new Error('Expected the current route to claim its head.');
		await postgres.changeRoute({ database: other }, { scope, previous: 1, revision: 2, active: false });
		await expect(store.finish(claim, { state: 3, reply: 3 })).rejects.toBeInstanceOf(postgres.StaleRouteError);
		await expect(store.block(claim)).rejects.toBeInstanceOf(postgres.StaleRouteError);
		await expect(peer.take(selection, 100)).rejects.toBeInstanceOf(postgres.StaleRouteError);
		await expect(postgres.changeRoute({ database }, { scope, previous: 1, revision: 3, active: true }))
			.rejects.toBeInstanceOf(postgres.StaleRouteError);
		await postgres.changeRoute({ database }, { scope, previous: 2, revision: 3, active: true });
		const current = postgres.open({ database, route: { scope, revision: 3 } });
		await expect(current.finish(claim, { state: 3, reply: 3 })).rejects.toBeInstanceOf(postgres.StaleRouteError);
		expect(await current.status(ticket)).toEqual({ type: 'pending' });
		expect(await current.status({ ...ticket, key: 'unknown' })).toEqual({ type: 'missing' });
		await expire(scope, 'a');
		expect(await actors.step(Counter, { store: current, scope })).toEqual({ type: 'committed', ticket });
		expect(await current.status(ticket)).toEqual({ type: 'committed', reply: 3 });
	});

	it('admits a turn before a worker exists and replays the exact committed outcome', async () => {
		const { scope, a } = fixture();
		const replacement = actors.open(Counter, { scope, id: 'a', store: peer });
		const submitted = await Promise.all([
			a.submit({ by: 5 }, { key: 'same' }),
			replacement.submit({ by: 5 }, { key: 'same' }),
		]);
		const ticket = submitted[0]!;
		expect(submitted).toEqual([ticket, ticket]);
		expect(ticket.sequence).toBe(1);
		expect(await a.status(ticket)).toEqual({ type: 'pending' });
		expect(await a.status({ ...ticket, sequence: Number.MAX_SAFE_INTEGER })).toEqual({ type: 'missing' });
		await expect(replacement.submit({ by: 6 }, { key: 'same' })).rejects.toMatchObject({ code: 'key_conflict' });
		expect(await actors.step(Counter, { scope, store: peer })).toEqual({ type: 'committed', ticket });
		expect(await a.wait(ticket, { signal: AbortSignal.timeout(1000) })).toEqual({ type: 'committed', reply: 5 });
		expect(await replacement.submit({ by: 5 }, { key: 'same' })).toEqual(ticket);
		expect(await actors.step(Counter, { scope, store })).toEqual({ type: 'idle' });
	});

	it('skips a locked actor head without choosing its successor', async () => {
		const { scope, a, b } = fixture();
		const first = await a.submit({ by: 5 }, { key: 'first' });
		const second = await a.submit({ by: 8 }, { key: 'second' });
		const independent = await b.submit({ by: 11 }, { key: 'first' });
		const owner = await database.reserve();
		try {
			await owner.unsafe('begin');
			await owner`select head from utils_actors.actors where scope = ${scope} and id = 'a' for update`;
			expect(await actors.step(Counter, { scope, store: peer })).toEqual({ type: 'committed', ticket: independent });
			expect(await a.status(second)).toEqual({ type: 'pending' });
		} finally {
			await owner.unsafe('rollback');
			owner.release();
		}
		expect(await actors.step(Counter, { scope, store })).toEqual({ type: 'committed', ticket: first });
		expect(await actors.step(Counter, { scope, store })).toEqual({ type: 'committed', ticket: second });
		expect(await a.status(second)).toEqual({ type: 'committed', reply: 13 });
		expect(await b.status(independent)).toEqual({ type: 'committed', reply: 11 });
	});

	it('rejects expired and replaced generations at commit', async () => {
		const { scope, a } = fixture();
		const ticket = await a.submit({ by: 5 }, { key: 'work' });
		const selection = { scope, kind: Counter.kind, version: Counter.version };
		const old = (await store.take(selection, 30_000))!;
		expect(old.ticket).toEqual(ticket);
		await expire(scope, 'a');
		expect(await store.finish(old, { state: 100, reply: 100 })).toBe(false);
		const replacement = (await peer.take(selection, 30_000))!;
		expect(replacement.generation).toBe(old.generation + 1);
		expect(await store.block(old)).toBe(false);
		expect(await store.finish(old, { state: 100, reply: 100 })).toBe(false);
		expect(await peer.finish(replacement, { state: 5, reply: 5 })).toBe(true);
		expect(await a.status(ticket)).toEqual({ type: 'committed', reply: 5 });
	});

	it('recovers both a lost worker and an acknowledged commit with a lost reply', async () => {
		const { scope, a } = fixture();
		const first = await a.submit({ by: 5 }, { key: 'before' });
		await crash(scope, 'claimed');
		expect(await a.status(first)).toEqual({ type: 'pending' });
		await expire(scope, 'a');
		expect(await actors.step(Counter, { scope, store: peer })).toEqual({ type: 'committed', ticket: first });
		const second = await a.submit({ by: 8 }, { key: 'after' });
		await crash(scope, 'committed');
		expect(await a.submit({ by: 8 }, { key: 'after' })).toEqual(second);
		expect(await a.status(second)).toEqual({ type: 'committed', reply: 13 });
		expect(await actors.step(Counter, { scope, store: peer })).toEqual({ type: 'idle' });
	});

	it('rolls back both the reply and head advance when settlement loses its transaction', async () => {
		const { scope, a } = fixture();
		const first = await a.submit({ by: 5 }, { key: 'first' });
		const second = await a.submit({ by: 8 }, { key: 'second' });
		const owned = (await store.take({ scope, kind: Counter.kind, version: Counter.version }, 30_000))!;
		const real = toDatabase(other);
		const failure = new Error('controlled failure before commit');
		const fault = postgres.open({
			database: {
				run: (query, options) => real.run(query, options),
				begin<Value>(work: (tx: Executor) => Promise<Value>, options?: BeginOptions): Promise<Value> {
					return real.begin(async (tx) => {
						expect(await work(tx)).toBe(true);
						throw failure;
					}, options);
				},
			},
		});
		await expect(fault.finish(owned, { state: 999, reply: 999, alarm: { at: 0, message: { by: 77 } } }))
			.rejects.toBe(failure);
		expect(await a.status(first)).toEqual({ type: 'pending' });
		expect(await a.status(second)).toEqual({ type: 'pending' });
		await expire(scope, 'a');
		expect(await actors.step(Counter, { scope, store })).toEqual({ type: 'committed', ticket: first });
		expect(await actors.step(Counter, { scope, store })).toEqual({ type: 'committed', ticket: second });
		expect(await a.status(first)).toEqual({ type: 'committed', reply: 5 });
		expect(await a.status(second)).toEqual({ type: 'committed', reply: 13 });
		expect(await actors.step(Counter, { scope, store })).toEqual({ type: 'idle' });
	});

	it('preserves the blocked head and refuses new work after a rejected transition', async () => {
		const { scope, a } = fixture();
		const head = await a.submit({ by: 3 }, { key: 'head' });
		const tail = await a.submit({ by: 2 }, { key: 'tail' });
		const cause = new Error('invalid external calculation');
		const Broken = {
			...Counter,
			receive() {
				throw cause;
			},
		};
		expect(await actors.step(Broken, { scope, store })).toEqual({ type: 'blocked', ticket: head, cause });
		expect(await a.status(head)).toEqual({ type: 'blocked' });
		expect(await a.status(tail)).toEqual({ type: 'pending' });
		expect(await a.submit({ by: 3 }, { key: 'head' })).toEqual(head);
		await expect(a.submit({ by: 1 }, { key: 'new' })).rejects.toMatchObject({ code: 'blocked' });
		expect(await actors.step(Counter, { scope, store: peer })).toEqual({ type: 'idle' });
	});

	it('keeps actor scopes and definition versions distinct', async () => {
		const { scope, a } = fixture();
		const old = await a.submit({ by: 3 }, { key: 'key' });
		const newer = actors.open({ ...Counter, version: '2' }, { scope, id: 'a', store });
		const neighbor = actors.open(Counter, { scope: scope + '-second', id: 'a', store: peer });
		await expect(newer.submit({ by: 3 }, { key: 'key' })).rejects.toMatchObject({ code: 'version' });
		await expect(neighbor.status(old)).rejects.toThrow('different actor');
		expect((await neighbor.submit({ by: 4 }, { key: 'key' })).sequence).toBe(1);
		expect(await actors.step({ ...Counter, version: '2' }, { scope, store })).toEqual({ type: 'idle' });
		expect(await actors.step(Counter, { scope, store })).toEqual({ type: 'committed', ticket: old });
	});

	it('commits JSON null as a receipt and advances state in the same turn', async () => {
		const { scope } = fixture();
		const counter = actors.define({
			...Counter,
			reply: schema.union([schema.number(), schema.literal(null)]),
			receive(state, { by }): { state: number; reply: number | null } {
				return { state: state + by, reply: state === 0 ? null : state + by };
			},
		});
		const actor = actors.open(counter, { scope, store, id: 'null-reply' });
		const first = await actor.submit({ by: 3 }, { key: 'one' });
		const second = await actor.submit({ by: 4 }, { key: 'two' });
		expect(await actors.step(counter, { scope, store: peer })).toEqual({ type: 'committed', ticket: first });
		expect(await actor.status(first)).toEqual({ type: 'committed', reply: null });
		expect(await actors.step(counter, { scope, store: peer })).toEqual({ type: 'committed', ticket: second });
		expect(await actor.status(second)).toEqual({ type: 'committed', reply: 7 });
	});

	it('keeps accepted keys when the pending limit defers a new admission', async () => {
		const { scope, a } = fixture();
		const first = await a.submit({ by: 1 }, { key: '1' });
		for (let sequence = 2; sequence <= 256; sequence++) {
			await a.submit({ by: 1 }, { key: String(sequence) });
		}
		expect(await a.submit({ by: 1 }, { key: '1' })).toEqual(first);
		await expect(a.submit({ by: 1 }, { key: '257' })).rejects.toMatchObject({ code: 'backlog' });
		expect(await actors.step(Counter, { scope, store: peer })).toEqual({ type: 'committed', ticket: first });
		expect((await a.submit({ by: 1 }, { key: '257' })).sequence).toBe(257);
	});
});

describe('ordered PostgreSQL actor alarms', () => {
	it('keeps a due alarm in order under concurrent admissions and across a killed claimant', async () => {
		const scope = crypto.randomUUID();
		const owner = actors.open(AlarmCounter, { scope, id: 'a', store });
		const sender = actors.open(AlarmCounter, { scope, id: 'a', store: peer });
		const arm = await owner.submit({ by: 0, at: 0 }, { key: 'arm' });
		expect(await actors.step(AlarmCounter, { scope, store })).toEqual({ type: 'committed', ticket: arm });
		const traffic: actors.Ticket[] = [];
		await crash(scope, 'claimed', AlarmCounter.kind, async () => {
			// Keep the original worker holding the promoted head while two independent clients submit.
			await Promise.all([owner, sender].map(async (client, lane) => {
				for (let i = 0; i < 40; i++) traffic.push(await client.submit({ by: 1 }, { key: `${lane}:${i}` }));
			}));
			expect(await actors.step(AlarmCounter, { scope, store: peer })).toEqual({ type: 'idle' });
		});
		await database`update utils_actors.actors set ready = 0 where scope = ${scope}`;
		const turn = await actors.step(AlarmCounter, { scope, store: peer });
		expect(turn).toMatchObject({ type: 'committed', ticket: { sequence: 2 } });
		if (turn.type !== 'committed') throw new Error('Expected the reclaimed alarm.');
		expect(await owner.status(turn.ticket)).toEqual({ type: 'committed', reply: 1000 });
		for (const [index, ticket] of traffic.toSorted((a, b) => a.sequence - b.sequence).entries()) {
			expect(ticket.sequence).toBe(index + 3);
			expect(await actors.step(AlarmCounter, { scope, store })).toEqual({ type: 'committed', ticket });
			expect(await owner.status(ticket)).toEqual({ type: 'committed', reply: 1001 + index });
		}
		expect(await actors.step(AlarmCounter, { scope, store })).toEqual({ type: 'idle' });
	});

	it('orders a due alarm ahead of new traffic even when the mailbox refuses that traffic', async () => {
		const scope = crypto.randomUUID();
		const actor = actors.open(AlarmCounter, { scope, id: 'a', store });
		await actor.submit({ by: 0, at: Number.MAX_SAFE_INTEGER }, { key: 'arm' });
		await actors.step(AlarmCounter, { scope, store });
		for (let i = 0; i < 256; i++) await actor.submit({ by: 1 }, { key: String(i) });
		// The database fixture makes the alarm due with a full mailbox and no active scanner.
		await database`update utils_actors.actors set alarm_at = 0 where scope = ${scope}`;
		await expect(actor.submit({ by: 1 }, { key: 'overflow' })).rejects.toMatchObject({ code: 'backlog' });
		const rows =
			await database`select sequence, input from utils_actors.messages where scope = ${scope} and sequence > 257`;
		expect(rows).toEqual([{ sequence: 258, input: { by: 1000 } }]);
		for (let i = 0; i < 257; i++) expect((await actors.step(AlarmCounter, { scope, store })).type).toBe('committed');
		expect((await actor.submit({ by: 1 }, { key: 'overflow' })).sequence).toBe(259);
	});

	it('replaces and cancels an armed generation and promotes a surviving alarm once across scanners', async () => {
		const scope = crypto.randomUUID();
		const actor = actors.open(AlarmCounter, { scope, id: 'a', store });
		const step = () => actors.step(AlarmCounter, { scope, store });
		await actor.submit({ by: 1, at: Number.MAX_SAFE_INTEGER }, { key: 'arm' });
		await step();
		await actor.submit({ by: 2, cancel: true }, { key: 'cancel' });
		await step();
		expect(await step()).toEqual({ type: 'idle' });
		await actor.submit({ by: 3, at: Number.MAX_SAFE_INTEGER }, { key: 'later' });
		await step();
		await actor.submit({ by: 4, at: 0 }, { key: 'replace' });
		await step();
		const turns = await Promise.all([step(), actors.step(AlarmCounter, { scope, store: peer })]);
		expect(turns.map((turn) => turn.type).sort()).toEqual(['committed', 'idle']);
		const turn = turns.find((turn) => turn.type === 'committed')!;
		expect(turn.ticket.sequence).toBe(5);
		expect(await actor.status(turn.ticket)).toEqual({ type: 'committed', reply: 1010 });
		expect(await step()).toEqual({ type: 'idle' });
	});

	it('preserves an admitted alarm when an earlier mailbox command cancels the armed slot', async () => {
		const scope = crypto.randomUUID();
		const actor = actors.open(AlarmCounter, { scope, id: 'a', store });
		await actor.submit({ by: 1, at: Number.MAX_SAFE_INTEGER }, { key: 'arm' });
		await actors.step(AlarmCounter, { scope, store });
		const cancel = await actor.submit({ by: 2, cancel: true }, { key: 'alarm:1' });
		await database`update utils_actors.actors set alarm_at = 0 where scope = ${scope}`;
		expect(await actors.step(AlarmCounter, { scope, store })).toEqual({ type: 'committed', ticket: cancel });
		const alarm = await actors.step(AlarmCounter, { scope, store });
		expect(alarm).toMatchObject({ type: 'committed', ticket: { sequence: 3 } });
		if (alarm.type !== 'committed') throw new Error('The alarm was already admitted.');
		expect(alarm.ticket.key).not.toBe(cancel.key);
		expect(await actor.status(alarm.ticket)).toEqual({ type: 'committed', reply: 1003 });
	});

	it('commits scheduled work beyond the former PostgreSQL retention ceiling', async () => {
		await checkRetention(store, async ({ scope }) => {
			await database`update utils_actors.actors set head = 4096, next = 4096 where scope = ${scope}`;
		});
	});
});

describe('PostgreSQL actor maintenance', () => {
	it('compacts payloads in bounded batches without admitting an old retry again', async () => {
		const { scope, a } = fixture();
		const first = await a.submit({ by: 2 }, { key: 'first' });
		const second = await a.submit({ by: 3 }, { key: 'second' });
		const third = await a.submit({ by: 5 }, { key: 'third' });
		await actors.step(Counter, { scope, store });
		await actors.step(Counter, { scope, store });
		expect(await store.compact({ ticket: third })).toBe(0);
		expect(await store.compact({ ticket: { ...second, key: 'another' } })).toBe(0);
		expect(await store.compact({ ticket: second, limit: 1 })).toBe(1);
		expect(await a.status(first)).toEqual({ type: 'expired' });
		expect(await a.status(second)).toEqual({ type: 'committed', reply: 5 });
		expect(await a.submit({ by: 2 }, { key: 'first' })).toEqual(first);
		await expect(a.submit({ by: 99 }, { key: 'first' })).rejects.toMatchObject({ code: 'key_conflict' });
		expect(await store.compact({ ticket: second })).toBe(1);
		expect(await store.compact({ ticket: second })).toBe(0);
		expect(await a.wait(second, { signal: AbortSignal.timeout(5000) })).toEqual({ type: 'expired' });
		expect(await actors.step(Counter, { scope, store })).toEqual({ type: 'committed', ticket: third });
		expect(await a.status(third)).toEqual({ type: 'committed', reply: 10 });
		const [stored] =
			await database`select input, reply from utils_actors.messages where scope = ${scope} and sequence = 1`;
		expect(stored).toEqual({ input: null, reply: null });
	});

	it('fences competing retry and skip decisions and audits both without rewriting actor state', async () => {
		const { scope, a } = fixture();
		const ticket = await a.submit({ by: 70 }, { key: 'first' });
		const next = await a.submit({ by: 2 }, { key: 'second' });
		const selection = { scope, kind: Counter.kind, version: Counter.version };
		const first = (await store.take(selection, 30_000))!;
		expect(await store.block(first)).toBe(true);
		const observed = (await store.blocked(ticket.address))!;
		expect(observed).toEqual({ ticket, generation: first.generation });
		const retry = { ...observed, action: 'retry' as const, operator: 'operator-a', reason: 'restored dependencies' };
		expect((await Promise.all([store.repair(retry), peer.repair(retry)])).sort()).toEqual([false, true]);
		expect(await a.status(ticket)).toEqual({ type: 'pending' });
		const second = (await peer.take(selection, 30_000))!;
		expect(second.ticket).toEqual(ticket);
		expect(await store.finish(first, { state: 90, reply: 90 })).toBe(false);
		expect(await peer.block(second)).toBe(true);
		expect(await store.repair(retry)).toBe(false);
		const blocked = (await store.blocked(ticket.address))!;
		expect(await store.repair({ ...blocked, action: 'skip', operator: 'operator-b', reason: 'invalid source' })).toBe(
			true,
		);
		expect(await a.status(ticket)).toEqual({ type: 'skipped' });
		expect(await a.submit({ by: 70 }, { key: 'first' })).toEqual(ticket);
		expect(await actors.step(Counter, { scope, store })).toEqual({ type: 'committed', ticket: next });
		expect(await a.status(next)).toEqual({ type: 'committed', reply: 2 });
		expect(await store.history(ticket)).toMatchObject([
			{ generation: first.generation, action: 'retry', operator: 'operator-a' },
			{ generation: second.generation, action: 'skip', operator: 'operator-b' },
		]);
		expect(await store.compact({ ticket })).toBe(1);
		expect(await a.status(ticket)).toEqual({ type: 'skipped' });
		expect(await store.history(ticket, { after: first.generation, limit: 1 })).toMatchObject([{ action: 'skip' }]);
	});
});

it('matches the shared work-queue model on PostgreSQL', async () => {
	await checkQueue(store);
});
