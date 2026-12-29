/**
 * Every statement of the workflow store matches its committed SQL, and PostgreSQL describes each one against the
 * installed schema. Set `UPDATE_SQL=1` to rewrite `workflow/postgres/statements.sql` after an intended change, then
 * review the diff.
 */
import { env } from 'node:process';
import { databaseUrl } from './fixtures/database.ts';
import { after, before, describe, it } from 'node:test';
import { expect } from '@std/expect';
import { readFileSync, writeFileSync } from 'node:fs';
import postgres from 'postgres';
import { helpers } from './fixtures/expressions.ts';
import * as sql from '@okikio/sql/postgres';
import { temporal } from '@okikio/duration/temporal';
import * as store from '@okikio/storage/workflow/postgres';
import * as tables from '../../packages/storage/workflow/postgres/schema/mod.ts';
import { exec, rows } from '../../packages/storage/workflow/postgres/queries.ts';
import * as groups from '../../packages/storage/workflow/postgres/statements/mod.ts';

const url = databaseUrl();
const client = postgres(url, { max: 2, onnotice() {} });
before(async () => {
	await store.migrate({ database: client });
});
after(async () => {
	await client.end({ timeout: 2 });
});

const {
	allocations,
	capacity,
	chain,
	claim: fairClaim,
	cleanups,
	controls,
	explain,
	history,
	hosts,
	inspect,
	jobs,
	limits,
	maintenance,
	operations,
	runs,
	scopes,
	shared,
} = groups;
const committed = new URL('../../packages/storage/workflow/postgres/statements.sql', import.meta.url);

/** Sample values; `describe` never sends them. */
const ns = 'n';
const id = '00000000-0000-0000-0000-000000000001';
const other = '00000000-0000-0000-0000-000000000002';
const at = temporal.Instant.fromEpochMilliseconds(0);
const definition = { kind: 'workflow' as const, id: 'd', version: '1' };
const host = { id: 'h', generation: 1 };
const claim = { generation: 1, host: 'h', hostGeneration: 1 };
const run = {
	namespace: ns,
	id,
	scope: 's',
	key: 'k',
	kind: 'workflow' as const,
	definition: 'd',
	version: '1',
	input: {},
	fingerprint: 'f',
	policy: {},
	policyhash: 'p',
	state: 'ready' as const,
	family: id,
	parent: null,
	cancellation: 'independent',
	reservation: {},
	trace: null,
	location: null,
};

const catalog: sql.CatalogType = {
	'migration.lock': tables.migrationLock,
	'migration.registration': tables.registrationLock,
	'migration.present': tables.present,
	'migration.stored': tables.stored,
	'migration.activeHost': tables.activeHost,
	'migration.lockTimeout': tables.lockTimeout,
	'migration.installed': tables.installed,
	...Object.fromEntries(tables.prepare.map((item, index) => [`migration.prepare.${index}`, item])),
	...Object.fromEntries(tables.install.map((item, index) => [`migration.install.${index}`, item])),
	'shared.named': shared.named(ns, shared.keys.usage),
	'runs.request': runs.request(ns, 'account', 'upload'),
	'runs.remember': runs.remember(ns, id, 'digest', { kind: 'undefined' }),
	'shared.history': shared.history(ns, id),
	'shared.due': shared.due(at),
	'shared.later': shared.later(1000),
	'shared.limits': shared.limits(),
	'runs.run': runs.run(ns, id),
	'runs.run.locked': runs.run(ns, id, true),
	'runs.keyed': runs.keyed(ns, { scope: 's', kind: 'workflow', definition: 'd', key: 'k' }),
	'runs.usage': runs.usage(ns, { id: 'p', version: '1' }),
	'runs.addSuccessor': runs.addSuccessor(ns, id),
	'runs.addChild': runs.addChild(ns, id),
	'runs.children': runs.children(ns, id, definition),
	'runs.admit': runs.admit(run),
	'runs.activations': runs.activations(ns, 'h'),
	'runs.ready': runs.ready(ns, [definition]),
	'runs.ready.at': runs.ready(ns, [definition], { scope: 's', priorities: [3] }, ['policy']),
	'runs.readyScopes': runs.readyScopes(ns, [definition], ['policy']),
	'runs.advance': runs.advance(ns, id, { ...claim, lease: 1000 }),
	'runs.activation': runs.activation(ns, id, claim),
	'runs.lockLocal': runs.lockLocal(ns, id, host),
	'history.checkpoint': history.checkpoint(ns, id, '0:', claim),
	'runs.lockCheckpoint': runs.lockCheckpoint(ns, id, host, 1, 'digest'),
	'history.allowance': history.allowance(ns, id, claim),
	'history.commitLocal': history.commitLocal(ns, id, sql.cte('budget', history.allowance(ns, id, claim)), {
		type: 'step',
		path: '0:',
		fingerprint: 'page',
		outcome: { type: 'success' },
		bytes: 40,
		maxInstructions: 2,
		remainingBytes: 400,
	}),
	'runs.extend': runs.extend(ns, id, 1000),
	'runs.rest': runs.rest(ns, id, 'waiting'),
	'runs.wake': runs.wake(ns, id),
	'runs.wake.state': runs.wake(ns, id, false),
	'runs.block': runs.block(ns, id, 'r'),
	'runs.block.release': runs.block(ns, id, 'r', true),
	'runs.note': runs.note(ns, id, 'r'),
	'runs.settle': runs.settle(ns, id, {}),
	'runs.close': runs.close(ns, id, 'completed'),
	'runs.control': runs.control(ns, id, true, 1),
	'runs.repair': runs.repair(ns, id, 'waiting'),
	'jobs.add': jobs.add({
		policyhash: 'policy',
		namespace: ns,
		id,
		run: id,
		path: 'p',
		definition: {},
		input: {},
		rules: {},
		state: 'ready',
		budget: 1,
		finalizer: false,
		location: null,
		affinity: null,
	}),
	'jobs.slots': jobs.slots(ns, 'h'),
	'allocations.displaced': allocations.displaced(ns, 'compute:c', 1),
	'allocations.units': allocations.units(ns, { jobId: id, generation: 1 }),
	'allocations.attempt': allocations.attempt(ns, { jobId: id, generation: 1 }),
	'allocations.record': allocations.record(ns, id, 'local', {
		jobId: id,
		runId: id,
		hostId: 'h',
		hostGeneration: 1,
		generation: 1,
	}, [{ id: 'c', generation: 1, capacity: 1 }]),
	'allocations.reserve': allocations.reserve(ns, id, { jobId: id, generation: 1 }),
	'allocations.pending': allocations.pending(ns, 10, id),
	'allocations.receipt': allocations.receipt(ns, id),
	'allocations.stop': allocations.stop(ns, id, 'closed'),
	'allocations.release': allocations.release(ns, id),
	'capacity.take': capacity.take(ns, 'compute:c', capacity.slot, 4, true),
	'capacity.take.except': capacity.take(ns, 'compute:c', capacity.slot, 4, true, [0, 1]),
	'capacity.take.wait': capacity.take(ns, 'compute:c', capacity.slot, 4, false),
	'capacity.confirm': capacity.confirm(ns, 'compute:c', capacity.slot, [0, 1]),
	'capacity.available': capacity.available(ns, 'compute:c', capacity.slot),
	'capacity.hold': capacity.hold(ns, 'compute:c', capacity.slot, 0, { id, generation: 1 }),
	'capacity.clear': capacity.clear(ns, 'compute:c'),
	'capacity.shrink': capacity.shrink(ns, 'compute:c', capacity.slot, 2),
	'capacity.grow': capacity.grow(ns, 'compute:c', capacity.slot, 0, 2),
	'capacity.take.under': capacity.take(ns, 'session:s', capacity.borrow, 1, true, [], 2),
	'capacity.confirm.under': capacity.confirm(ns, 'session:s', capacity.borrow, [0], 2),
	'capacity.present': capacity.present(ns, 'session:s', capacity.borrow, 2),
	'jobs.candidates': jobs.candidates(ns, { definitions: [definition], lineage: [], affinity: {} }),
	'jobs.candidates.nonblocking': jobs.candidates(ns, {
		policyHashes: ['policy'],
		definitions: [definition],
		lineage: [],
		affinity: {},
		wait: false,
	}),
	'jobs.candidates.finalizer': jobs.candidates(ns, { definitions: [], lineage: [], affinity: {}, finalizer: true }),
	'jobs.candidates.leaf': jobs.candidates(ns, {
		definitions: [definition],
		lanes: ['activity:d@1'],
		lineage: [],
		affinity: {},
		leaf: 'band:3/s',
		limit: 4,
	}),
	'jobs.candidates.before': jobs.candidates(ns, { definitions: [], lineage: [], affinity: {}, before: 0, limit: 4 }),
	'claim.ready': fairClaim.ready(ns, ['activity:d@1']),
	'claim.ready.finalizer': fairClaim.ready(ns, ['activity:d@1'], false, ['policy']),
	'claim.states.sample': fairClaim.states(ns, { limit: 256 }),
	'claim.states.wide': fairClaim.states(ns, Array.from({ length: 300 }, (_, i) => `band:3/s${i}`)),
	'claim.states': fairClaim.states(ns, ['', 'band:3']),
	'claim.weights': fairClaim.weights(ns, ['s']),
	'claim.charge': fairClaim.charge(ns, [{ path: 'band:3', pass: 10, vtime: 5 }]),
	'claim.clearCharge': fairClaim.clearCharge(ns, id),
	'claim.charge.refund': fairClaim.charge(ns, [{ path: 'band:3', pass: -10 }]),
	'claim.held': fairClaim.held(ns, id, 1),
	'claim.status': fairClaim.status(ns, id),
	'claim.activations': fairClaim.activations(ns, ['', 'band:3']),
	'claim.activate': fairClaim.activate(ns, 'band:3', 1),
	'claim.bands': fairClaim.bands(ns, ['', 's']),
	'limits.policies.sample': limits.policies(ns, { limit: 256 }),
	'limits.policies': limits.policies(ns, ['s']),
	'limits.lockScope': limits.lockScope(ns, 's'),
	'limits.scopeActive': limits.scopeActive(ns, 's'),
	'limits.spendScope': limits.spendScope(ns, 's', 250),
	'limits.keyPolicies': limits.keyPolicies(ns, ['k']),
	'limits.lockKey': limits.lockKey(ns, 'k'),
	'limits.keyActive': limits.keyActive(ns, 'k'),
	'limits.spendKey': limits.spendKey(ns, 'k', 250),
	'limits.configureScope': limits.configureScope(ns, 's', {
		weight: 1000,
		maxActive: 2,
		rateMilli: 1000,
		burst: 1,
		topBand: null,
		paused: false,
	}),
	'limits.configureKey': limits.configureKey(ns, 'k', { maxActive: 2, rateMilli: null, burst: null, paused: false }),
	'jobs.due': jobs.due(ns, id),
	'jobs.claim': jobs.claim(ns, id, { sequence: 1, ...claim, lease: 1000, deadline: 2000 }),
	'jobs.start': jobs.start(ns, id, 1, 1),
	'jobs.guard': jobs.guard(ns, { job: id, run: other, ...claim }),
	'jobs.extend': jobs.extend(ns, id, 1000),
	'jobs.at': jobs.at(ns, id, 'finalizer'),
	'jobs.revokeAttempts': jobs.revokeAttempts(ns, id, { prefix: 'p/' }),
	'jobs.revokeAttempts.ordinary': jobs.revokeAttempts(ns, id, { ordinary: true }),
	'jobs.revoke': jobs.revoke(ns, id, { prefix: 'p/' }, {}),
	'jobs.cancelAttempts': jobs.cancelAttempts(ns, id, {}),
	'jobs.cancel': jobs.cancel(ns, id, {}),
	'jobs.settle': jobs.settle(ns, id, 1, 'success', {}),
	'jobs.abandon': jobs.abandon(ns, id, 1),
	'jobs.block': jobs.block(ns, id, {}),
	'jobs.retry': jobs.retry(ns, id, {}, 1000),
	'jobs.finish': jobs.finish(ns, id, 'completed', {}),
	'jobs.lostClaims': jobs.lostClaims(ns, 10),
	'jobs.lostClaim': jobs.lostClaim(ns, id),
	'jobs.repairable': jobs.repairable(ns, id),
	'jobs.restart': jobs.restart(ns, id, 1),
	'hosts.node': hosts.node(ns, 'c'),
	'hosts.saveNode': hosts.saveNode(ns, { id: 'c', generation: 1, value: {} }),
	'hosts.nodeShare': hosts.nodeShare(ns, 'c'),
	'hosts.register': hosts.register({
		policyHashes: ['policy'],
		namespace: ns,
		id: 'h',
		definitions: [],
		engine: 'e',
		activations: 1,
		activities: 1,
		lease: 1000,
		compute: [],
		affinity: {},
	}),
	'hosts.lineage': hosts.lineage(ns, host),
	'hosts.guard': hosts.guard(ns, host, 'share'),
	'hosts.guard.update': hosts.guard(ns, host, 'update'),
	'hosts.renew': hosts.renew(ns, host, 1000),
	'hosts.drain': hosts.drain(ns, host),
	'history.steps': history.steps(ns, id),
	'history.instruction': history.instruction(ns, id, 'p'),
	'history.race': history.race(ns, id, 'p'),
	'history.count': history.count(ns, id),
	'history.count.roots': history.count(ns, id, null),
	'history.count.nested': history.count(ns, id, 'p'),
	'history.add': history.add({
		namespace: ns,
		run: id,
		path: 'p',
		fingerprint: 'f',
		type: 'sleep',
		job: null,
		child: null,
		due: at,
		discard: false,
		outcome: null,
		bytes: 1,
		event: null,
		event_key: null,
		parent: null,
		branches: null,
	}),
	'history.record': history.record(ns, id, 'p', {}, 1),
	'history.outcomes': history.outcomes(ns, id, ['p']),
	'history.waiting': history.waiting(ns, id, 'e', 'k'),
	'history.abandoned': history.abandoned(ns, id, 'p/'),
	'history.pending': history.pending(ns, id, 'p'),
	'history.wakeable': history.wakeable(ns, 10),
	'history.event': history.event(ns, id, 'e', 'k'),
	'history.deliver': history.deliver({
		namespace: ns,
		run: id,
		event: 'e',
		key: 'k',
		value: {},
		fingerprint: 'f',
		bytes: 1,
	}),
	'history.received': history.received(ns, id, 'e', 'k'),
	'history.received.before': history.received(ns, id, 'e', 'k', at),
	'history.report': history.report(ns, id, other, 'e'),
	'history.saveReport': history.saveReport({
		namespace: ns,
		run: id,
		job: other,
		effect: 'e',
		generation: 1,
		sequence: 1,
		attempt: 1,
		revision: id,
		occurrence: {},
		bytes: 1,
	}),
	'history.reports': history.reports(ns, { id, scope: 's' }, false),
	'history.reports.children': history.reports(ns, { id, scope: 's' }, true),
	'cleanups.defer': cleanups.defer({ namespace: ns, run: id, path: 'p', scope: null, request: {} }),
	'cleanups.unfinished': cleanups.unfinished(ns, id),
	'cleanups.unfinished.scope': cleanups.unfinished(ns, id, 's'),
	'cleanups.queue': cleanups.queue(ns, id),
	'cleanups.queue.scope': cleanups.queue(ns, id, 's'),
	'cleanups.start': cleanups.start(ns, id, 'p', { job: other, child: null }),
	'cleanups.end': cleanups.end(ns, id, 'p', 'completed', {}),
	'cleanups.of': cleanups.of(ns, id, other),
	'cleanups.failedChild': cleanups.failedChild(ns, id),
	'cleanups.state': cleanups.state(ns, id, 'p'),
	'cleanups.finished': cleanups.finished(ns, 10),
	'cleanups.receipt': cleanups.receipt(ns, id, 'k'),
	'cleanups.save': cleanups.save({ namespace: ns, job: id, key: 'k', contract: 'c', fingerprint: 'f', value: {} }),
	'cleanups.decide': cleanups.decide({
		namespace: ns,
		id,
		run: other,
		epoch: 1,
		actor: 'a',
		reason: 'r',
		action: 'pause',
	}),
	'chain.busy': chain.busy(ns, { id, family: other }),
	'chain.request': chain.request(ns, id, {}),
	'chain.next': chain.next(ns, id, { id: other, input: {}, fingerprint: 'f' }),
	'chain.link': chain.link(ns, id, other),
	'maintenance.next': maintenance.next(ns),
	'maintenance.next.filtered': maintenance.next(ns, {
		policyHashes: ['policy'],
		workflows: [definition],
		activities: [],
		finalizers: [definition],
	}),
	'maintenance.expired': maintenance.expired(ns, 10),
	'maintenance.orphans': maintenance.orphans(ns, 10),
	'maintenance.family': maintenance.family(ns),
	'maintenance.more': maintenance.more(ns),
	...Object.fromEntries(
		maintenance.order.map((table) => [`maintenance.purge.${table.name}`, maintenance.purge(table, ns, id, 10)]),
	),
	'maintenance.prune': maintenance.prune(ns, id, 10),
	'inspect.timeout': inspect.timeout,
	'inspect.observed': inspect.observed,
	'inspect.owner': inspect.owner(ns, { id, scope: 's', definition }),
	'inspect.jobPage': inspect.jobPage(ns, id, null, 11),
	'inspect.jobPage.after': inspect.jobPage(ns, id, other, 11),
	'inspect.totals': inspect.totals(ns, id),
	'inspect.job': inspect.job(ns, id, other),
	'inspect.attemptPage': inspect.attemptPage(ns, id, { job: other, after: { job: other, generation: 1 }, limit: 11 }),
	'inspect.waitPage': inspect.waitPage(ns, id, 'p', 11),
	'inspect.progressPage': inspect.progressPage(ns, id, { job: other, effect: 'e' }, 11),
	'inspect.historyRange': inspect.historyRange(ns, id),
	'inspect.historyPage': inspect.historyPage(ns, id, 1, 11),
	'inspect.queuePage': inspect.queuePage(ns, 's', ['ready'], { created: at, id }, 11),
	'inspect.queueTotals': inspect.queueTotals(ns, 's', ['ready']),
	'inspect.queueDue': inspect.queueDue(ns, 's', ['ready']),
	'inspect.hostPage': inspect.hostPage(ns, 'h', 11),
	'scopes.ensure': scopes.ensure(ns, scopes.nodes('band:3/s')),
	'scopes.values': scopes.values('', 500),
	'scopes.rename': scopes.rename('a//b', 'a%2F%2Fb'),
	'scopes.leaves': scopes.leaves({ namespace: '', leaf: '' }, 500),
	'scopes.topBand': scopes.topBand(ns, ['', 's']),
	'capacity.summary': capacity.summary(ns, null, 11),
	'capacity.summary.after': capacity.summary(ns, { owner: 'compute:c', dimension: capacity.slot }, 11),
	'operations.record': operations.record(ns, [{ scope: 's', dispatched: 2, cost: 3, waitSum: 10, waitMax: 7 }], 0),
	'operations.expire': operations.expire(ns, 14),
	'operations.dispatchPage': operations.dispatchPage(ns, 's', { from: at, to: at }, at, 11),
	'operations.scopePage': operations.scopePage(ns, 's', 's/a', 11),
	'operations.scopePage.all': operations.scopePage(ns, '', null, 11),
	'operations.keyPage': operations.keyPage(ns, 'k', 11),
	'operations.change': operations.change({
		namespace: ns,
		kind: 'scope',
		target: 's',
		action: 'configure',
		actor: 'a',
		reason: 'r',
		detail: {},
	}),
	'controls.scopeRevision': controls.scopeRevision(ns, 's'),
	'controls.keyRevision': controls.keyRevision(ns, 'k'),
	'controls.host': controls.host(ns, 'h'),
	'controls.matching': controls.matching(ns, { scope: 's', states: ['ready'], definition, before: at }, 11),
	'controls.matching.all': controls.matching(ns, { scope: '', states: [...controls.cancellable] }, 11),
	'controls.counted': controls.counted(ns, { scope: 's', states: ['ready', 'waiting'] }),
	'controls.job': controls.job(ns, id, other),
	'controls.move': controls.move(ns, other, 'band:1/s'),
	'explain.job': explain.job(ns, id, other),
	'explain.servers': explain.servers(ns, definition, 'policy'),
	'explain.ahead': explain.ahead(ns, { id, leaf: 'band:3/s', class: 'start', available: at }),
};

describe('workflow statements', () => {
	it('covers every statement the modules export', () => {
		const covered = new Set(Object.keys(catalog).map((key) => key.split('.').slice(0, 2).join('.')));
		const exported = Object.entries(groups).flatMap(([group, module]) =>
			Object.keys(module).map((name) => `${group}.${name}`)
		);
		expect(exported.filter((key) => !covered.has(key) && !helpers.has(key))).toEqual([]);
	});

	it('match the committed SQL', () => {
		const text = sql.render(catalog);
		if (env.UPDATE_SQL === '1') writeFileSync(committed, text);
		expect(text).toBe(readFileSync(committed, 'utf8'));
	});

	it('adds concurrent charges and refunds without lowering virtual time or crossing namespaces', async () => {
		const namespace = crypto.randomUUID();
		const other = crypto.randomUUID();
		await client`insert into utils_workflow.nodes (namespace, path, depth, pass, vtime)
			values (${namespace}, 'band:3', 1, 10, 7), (${namespace}, 'band:3/a', 2, 8, 1),
				(${other}, 'band:3', 1, 5, 2)`;
		try {
			await Promise.all([1, 2].map((delta) =>
				client.begin(async (transaction) => {
					await exec(
						transaction,
						fairClaim.charge(namespace, [
							{ path: 'band:3', pass: delta, vtime: 5 },
							{ path: 'band:3/a', pass: delta, vtime: delta + 1 },
						]),
					);
				})
			));
			await client.begin(async (transaction) => {
				await exec(transaction, fairClaim.charge(namespace, [{ path: 'band:3', pass: -2 }]));
				const paths = ['band:3', 'band:3/a'];
				const state = await rows(transaction, fairClaim.states(namespace, paths));
				expect(state.sort((a, b) => a.path.length - b.path.length)).toEqual([
					{ path: 'band:3', pass: 11, vtime: 7 },
					{ path: 'band:3/a', pass: 11, vtime: 3 },
				]);
				expect(await rows(transaction, fairClaim.states(other, paths))).toEqual([{
					path: 'band:3',
					pass: 5,
					vtime: 2,
				}]);
			});
		} finally {
			await client`delete from utils_workflow.nodes where namespace in (${namespace}, ${other})`;
		}
	});

	it('reads charged paths beyond the parameter limit without crossing namespaces', async () => {
		const namespace = crypto.randomUUID();
		const paths = Array.from({ length: 65_536 }, (_, index) => `band:3/t${index}`);
		const last = paths.at(-1)!;
		await client.begin(async (transaction) => {
			await transaction`insert into utils_workflow.nodes (namespace, path, depth, pass, vtime)
				values (${namespace}, ${last}, 2, 0, 7),
					(${namespace}, ${paths[0]!}, 2, 0, 0),
					(${namespace}, 'band:3/outside', 2, 10, 1),
					(${namespace + '-other'}, ${last}, 2, 5, 1)`;
			// A generic plan must parse the path set once even when many charged rows miss it.
			await transaction`set local plan_cache_mode = force_generic_plan`;
			await transaction`set local statement_timeout = '5000ms'`;
			await transaction`insert into utils_workflow.nodes (namespace, path, depth, pass, vtime)
				select ${namespace}, 'band:3/idle' || i, 2, 1, 0 from generate_series(1, 1000) as i`;
			const expected = [{ path: last, pass: 0, vtime: 7 }];
			expect(await rows(transaction, fairClaim.states(namespace, paths))).toEqual(expected);
			expect(await rows(transaction, fairClaim.states(namespace, [paths[0]!, last]))).toEqual(expected);
			await transaction`delete from utils_workflow.nodes where namespace in (${namespace}, ${namespace + '-other'})`;
		});
	});

	it('parse, plan and return their declared columns against the installed schema', async () => {
		const problems = await sql.describe(catalog, async (text) => {
			const found = await client.unsafe(text).describe();
			return { parameters: found.types.length, columns: found.columns.map((column) => column.name) };
		});
		expect(problems).toEqual([]);
	});
});
