/**
 * `explain`: why one job is or is not claimed now. It runs the claim's tests one by one, in the claim's order, and
 * reports each one, so an operator sees every reason at once instead of only the first:
 *
 * ```text
 * available   ready, and its available time has come
 * paused      its run is not paused (a finalizer still runs)
 * lane        a live host that is not draining serves its definition
 * scope       no scope on its path is paused, at maxActive or out of rate starts
 * constraint  no key it names is paused, at maxActive or out of rate starts
 * capacity    a serving host has a free slot, with a free unit on every compute node above it and in its session
 * band        the band it waits in, and whether a top band lowered it
 * turn        no ready job of its leaf comes first
 * ```
 *
 * The answer is a snapshot. A claim on another host can change it a moment later.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import type { Executor } from '@okikio/sql/postgres';
import { type Temporal, temporal } from '@okikio/duration/temporal';
import { ExecutionError } from '@okikio/workflow/execution';
import type { ReferenceType } from '@okikio/workflow/execution';
import { capacity, explain as statements, limits } from '../statements/mod.ts';
import { date, uuid } from '../stored.ts';
import { prefixes } from '../fairness.ts';
import { due, emission } from '../limits.ts';
import { type CheckType, ExplanationSchema, type ExplanationType } from './schemas.ts';
import { type ContextType, owner, reference, snapshot } from './page.ts';

/** The row of `statements.job`. */
type JobRowType = sql.RowOfShape<ReturnType<typeof statements.job> extends sql.Select<infer S> ? S : never>;

/** The time a rate allows its next start, given how far its next free start is ahead now. */
function nextStart(at: Temporal.Instant, rateMilli: number, burst: number | null, wait: number): string | null {
	const late = wait - emission(rateMilli) * ((burst ?? 1) - 1);
	return late <= 0 ? null : date(at.add({ milliseconds: Math.ceil(late) }));
}

function pass(check: CheckType['check'], detail: string): CheckType {
	return { check, passed: true, detail, nextAt: null };
}

function fail(check: CheckType['check'], detail: string, nextAt: string | null = null): CheckType {
	return { check, passed: false, detail, nextAt };
}

/** The scope check: the first scope on the path that holds the job, root first. */
async function scope(
	transaction: Executor,
	namespace: string,
	row: JobRowType,
	at: Temporal.Instant,
): Promise<CheckType> {
	const paths = prefixes(row.scope);
	const policies = new Map(
		(await sql.rows(transaction, limits.policies(namespace, paths))).map((item) => [item.path, item]),
	);
	for (const path of paths) {
		const policy = policies.get(path);
		if (policy === undefined) continue;
		const name = path === '' ? 'the namespace' : `scope ${path}`;
		if (policy.paused) return fail('scope', `${name} is paused`);
		if (policy.rateMilli !== null && !due(policy, policy.wait)) {
			return fail(
				'scope',
				`${name} has no rate start free`,
				nextStart(at, policy.rateMilli, policy.burst, policy.wait),
			);
		}
		if (policy.maxActive !== null && path !== '') {
			const active = (await sql.one(transaction, limits.scopeActive(namespace, path)))!.count;
			if (active >= policy.maxActive) return fail('scope', `${name} is at maxActive ${policy.maxActive}`);
		}
	}
	return pass('scope', 'no scope on the path holds it');
}

/** The constraint check: the first key the job names that holds it. */
async function constraint(transaction: Executor, namespace: string, keys: readonly string[], at: Temporal.Instant) {
	if (keys.length === 0) return pass('constraint', 'it names no constraint key');
	for (const policy of await sql.rows(transaction, limits.keyPolicies(namespace, [...keys].sort()))) {
		if (policy.paused) return fail('constraint', `key ${policy.key} is paused`);
		if (policy.rateMilli !== null && !due(policy, policy.wait)) {
			const nextAt = nextStart(at, policy.rateMilli, policy.burst, policy.wait);
			return fail('constraint', `key ${policy.key} has no rate start free`, nextAt);
		}
		if (policy.maxActive !== null) {
			const active = (await sql.one(transaction, limits.keyActive(namespace, policy.key)))!.count;
			if (active >= policy.maxActive) {
				return fail('constraint', `key ${policy.key} is at maxActive ${policy.maxActive}`);
			}
		}
	}
	return pass('constraint', `no key of ${keys.length} holds it`);
}

/** The capacity check over the serving hosts, their compute nodes and the job's session. */
async function room(
	transaction: Executor,
	namespace: string,
	row: JobRowType,
	servers: readonly { id: string; compute: unknown; slots: number; active: number }[],
): Promise<CheckType> {
	const session = (row.location as { session?: { id?: unknown } } | null)?.session?.id;
	if (typeof session === 'string') {
		const owner = capacity.session(session);
		const units = (await sql.one(transaction, capacity.present(namespace, owner, capacity.borrow, 2 ** 31 - 1)))!.count;
		const free = (await sql.one(transaction, capacity.available(namespace, owner, capacity.borrow)))!.count;
		if (units > 0 && free === 0) return fail('capacity', `session ${session} has every borrow held`);
	}
	const free = new Map<string, number>();
	for (const host of servers) {
		if (host.active >= host.slots) continue;
		const nodes = Array.isArray(host.compute) ? host.compute.filter((id) => typeof id === 'string') : [];
		let open = true;
		for (const id of nodes) {
			if (!free.has(id)) {
				free.set(
					id,
					(await sql.one(transaction, capacity.available(namespace, capacity.node(id), capacity.slot)))!.count,
				);
			}
			if (free.get(id) === 0) open = false;
		}
		if (open) return pass('capacity', `host ${host.id} has a free slot`);
	}
	return fail('capacity', servers.length === 0 ? 'no host serves it' : 'every serving host or compute node is full');
}

/** Run every check on one job of `ref`. */
export async function explain(
	context: ContextType,
	input: ReferenceType,
	id: string,
): Promise<ExplanationType> {
	const { ref } = reference(context.namespace, input);
	const job = uuid(id), namespace = context.namespace;
	return await snapshot(context.database, async (transaction, observedAt, at) => {
		await owner(transaction, ref);
		const row = await sql.one(transaction, statements.job(namespace, ref.id, job));
		if (row === undefined) throw new ExecutionError('inspection_reference');
		const checks: CheckType[] = [];
		if (row.state === 'ready') {
			const early = temporal.Instant.compare(row.available, at) > 0;
			checks.push(
				early
					? fail('available', 'it waits for its available time', date(row.available))
					: pass('available', 'it is ready and due'),
			);
		} else {
			const detail = row.state === 'claimed' ? `it is claimed by host ${row.host ?? 'unknown'}` : `it is ${row.state}`;
			checks.push(fail('available', detail, row.state === 'claimed' ? date(row.expires) : null));
		}
		const paused = row.paused && !row.finalizer;
		checks.push(
			paused ? fail('paused', 'its run is paused') : pass('paused', 'its run is not paused'),
		);
		const servers = await sql.rows(transaction, statements.servers(namespace, row.definition, row.policyHash));
		checks.push(
			servers.length === 0
				? fail('lane', 'no live host serves its definition and policy')
				: pass('lane', `${servers.length} live hosts serve it`),
		);
		checks.push(await scope(transaction, namespace, row, at));
		checks.push(await constraint(transaction, namespace, row.constraints, at));
		checks.push(await room(transaction, namespace, row, servers));
		const band = row.leaf === null ? null : Number(row.leaf.slice(5, row.leaf.indexOf('/')));
		checks.push(
			band === null ? fail('band', 'it has no leaf, so a fair claim never takes it') : pass(
				'band',
				band > row.priority ? `band ${band}; it asked for ${row.priority}, a top band lowered it` : `band ${band}`,
			),
		);
		if (row.leaf === null || row.state !== 'ready') checks.push(fail('turn', 'it is not waiting in a leaf'));
		else {
			const ahead = (await sql.one(transaction, statements.ahead(namespace, { ...row, leaf: row.leaf })))!.count;
			checks.push(
				ahead === 0
					? pass('turn', 'it is next in its leaf')
					: fail('turn', `${ahead} ready jobs of its leaf come first`),
			);
		}
		return ExplanationSchema.parse({ observedAt, job: row.id, state: row.state, leaf: row.leaf, checks });
	});
}
