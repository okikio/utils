import * as record from '@okikio/collection/record';
import { ExecutionError, placement } from '@okikio/workflow';
import type { ComputeType, EngineAffinityType } from '@okikio/workflow';
import { address, decode, encode, fingerprint } from '@okikio/workflow/execution';
import type { ActivationType, Claim, HostType, IdentityType, JobType } from '@okikio/workflow';
import * as tables from './schema/mod.ts';
import type { AllocationType, StopType } from './store.ts';
import { allocations, capacity, hosts, jobs, runs } from './statements/mod.ts';
import { after, afterCompiled, exec, iso, one, rows, RunSchema, transact } from './queries.ts';
import { capacityLock, lockHost, lockPlacement, lockUnits, MaximumUnits, referenceOf, syncUnits } from './admission.ts';
import { fairBatch, frontier, nextRun } from './claim.ts';
import { lane } from './fairness.ts';
import { type StoreSession, timeouts } from './session.ts';
import { isPool } from './connection.ts';
import { toQuery } from '@okikio/sql/postgres';

/** Null keeps unrestricted hosts compatible. Malformed data must never expand a host’s eligibility. */
function policyHashes(value: unknown): string[] | undefined {
	if (value === null) return undefined;
	if (!Array.isArray(value) || !value.every((hash) => typeof hash === 'string')) {
		throw new ExecutionError('policy_binding', 'Invalid worker policy fingerprints.');
	}
	return value;
}
/**

 * Publish one executor lifetime with its definitions and limits. Replacement gets a new generation

 * so old claims cannot act as the new host.

 */
async function runRegister(
	session: StoreSession,
	id: string,
	definitions: readonly IdentityType[],
	engine: string,
	capacity: { readonly activations: number; readonly activities: number },
	leaseMs: number,
	registration?: {
		readonly compute?: ComputeType;
		readonly affinity?: EngineAffinityType;
		/** Match the full policy saved at admission. Omit for unrestricted hosts. An empty list accepts no work. */
		readonly policyHashes?: readonly string[];
	},
): Promise<HostType> {
	const hashes = registration?.policyHashes === undefined ? null : [...new Set(registration.policyHashes)];
	const lineage = placement.path(registration?.compute);
	for (const node of lineage) {
		if (node.capacity !== undefined && node.capacity > MaximumUnits) {
			throw new RangeError(`This store supports a compute capacity of at most ${MaximumUnits}.`);
		}
	}
	const supplied = registration?.affinity ?? {};
	record.assert(supplied, 'host affinity');
	const affinity = Object.freeze({ ...supplied });
	for (const value of Object.values(affinity)) {
		if (
			!['string', 'boolean', 'number'].includes(typeof value) ||
			(typeof value === 'number' && !Number.isFinite(value))
		) throw new TypeError('Invalid host affinity.');
	}
	return await session.transaction(async (transaction) => {
		// New registrations cannot cross the version check and an actual schema upgrade.
		await exec(transaction, tables.registrationLock);
		if ((await one(transaction, tables.stored))?.version !== tables.revision) {
			throw new ExecutionError('schema_version');
		}
		await lockPlacement(session.scope, transaction, lineage);
		for (const node of lineage) {
			const saved = await one(transaction, hosts.node(session.namespace, node.id));
			if (
				saved &&
				(saved.generation > node.generation ||
					(saved.generation === node.generation && await fingerprint(saved.value) !== await fingerprint(node)))
			) {
				throw new ExecutionError('compute_conflict');
			}
			await exec(
				transaction,
				hosts.saveNode(session.namespace, { id: node.id, generation: node.generation, value: node }),
			);
			// saveNode waited for every claim that holds a share lock on this node, so its units are not in use here.
			await syncUnits(session.scope, transaction, node, saved !== undefined && saved.generation !== node.generation);
		}
		const registered = await one(
			transaction,
			hosts.register({
				namespace: session.namespace,
				id,
				definitions: [...definitions],
				policyHashes: hashes,
				engine,
				activations: capacity.activations,
				activities: capacity.activities,
				lease: leaseMs,
				compute: [...lineage],
				affinity,
			}),
		);
		return Object.freeze({ id, generation: registered!.generation });
	});
}

/**
 * Extend a live host registration, using the database clock.
 * The generation check rejects a replaced host. Expiry cannot be undone by renewal.
 * Renew this registration before renewing the attempts that depend on it.
 */
async function runRenewHost(session: StoreSession, host: HostType, leaseMs: number): Promise<void> {
	await session.transaction(async (transaction) => {
		await lockHost(session.scope, transaction, host, 'update');
		await exec(transaction, hosts.renew(session.namespace, host, leaseMs));
	});
}

/** Stop admission for this generation only; an older host cannot drain its replacement. */
async function runLeave(session: StoreSession, host: HostType): Promise<void> {
	await exec(session.database, hosts.drain(session.namespace, host));
}

/**
 * Claim a ready workflow turn only when the current host has activation capacity. The transaction
 * records permission before the worker rebuilds code.
 */
async function runActivate(
	session: StoreSession,
	host: HostType,
	definitions: readonly IdentityType[],
): Promise<ActivationType | undefined> {
	return await session.transaction(async (transaction) => {
		await lockHost(session.scope, transaction, host);
		const capacity =
			(await after(transaction, capacityLock(session.scope, host), runs.activations(session.namespace, host.id)))!;
		if (capacity.active >= capacity.limit) return;
		// The next run in fair order across scopes, not the oldest run of the namespace.
		const found = await nextRun(transaction, session.namespace, [...definitions], policyHashes(capacity.policyHashes));
		if (!found) return;
		const run = RunSchema.parse(found);
		if (!definitions.some((entry) => address(entry) === address(referenceOf(session.scope, run).definition))) {
			await exec(transaction, runs.block(session.namespace, run.id, 'missing_version'));
			return;
		}
		const generation = run.generation + 1;
		await exec(
			transaction,
			runs.advance(session.namespace, run.id, {
				generation,
				host: host.id,
				hostGeneration: host.generation,
				lease: run.policy.claims.leaseMs,
			}),
		);
		return {
			claim: session.claim(run, run.id, generation, 0, host),
			ref: referenceOf(session.scope, run),
			trace: run.trace,
			...(run.location === undefined ? {} : { location: run.location }),
			input: encode(decode(run.input as ReturnType<typeof encode>), run.policy.limits.inputBytes),
			policy: run.policy,
		};
	});
}

/**
 * Reserve one eligible activity and all required ancestor capacity in one transaction. Competing hosts
 * must not each admit against the same free slot. This is `takeBatch()` with a limit of one.
 */
async function runTake(
	session: StoreSession,
	host: HostType,
	definitions: readonly IdentityType[],
	finalizer?: boolean,
): Promise<JobType | undefined> {
	return (await runTakeBatch(session, host, definitions, {
		limit: 1,
		...(finalizer === undefined ? {} : { finalizer }),
	}))[
		0
	];
}

/**
 * Workers alternate ordinary work and finalizers. Reuse the template for
 * each selection only while all of its bindings match. A host replacement
 * or a change in eligible lanes must compile a new generation check.
 */
function queuePoll(session: StoreSession, host: HostType, lanes: string[], finalizer?: boolean) {
	const key = JSON.stringify([host.id, host.generation, lanes]);
	const previous = session.polls.get(finalizer);
	if (previous?.key === key) return previous;
	const statement = hosts.poll(session.namespace, host, lanes, finalizer);
	const plan = { key, statement, query: toQuery(statement) };
	session.polls.set(finalizer, plan);
	return plan;
}

/**
 * Reserve up to `limit` eligible activities in one transaction, so a host with many free slots fills them with
 * one set of host and capacity checks per batch. An empty lane needs only the live host check on a flat host.
 *
 * Locks, in this order: share locks on the host's compute ancestors and host row, the host's
 * slot check, the candidate runs (skipping runs another claim holds), then free capacity units of each ancestor
 * that declares a capacity, root first (lockUnits). Units are separate rows, so hosts under one shared node lock
 * different units and claim at the same time. The batch never takes more jobs than the host's free slots or the
 * units it locked on any ancestor.
 */
async function runTakeBatch(
	session: StoreSession,
	host: HostType,
	definitions: readonly IdentityType[],
	options: { readonly limit: number; readonly finalizer?: boolean; readonly wait?: boolean },
): Promise<readonly JobType[]> {
	if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 64) {
		throw new RangeError('A claim batch takes 1 to 64 jobs.');
	}
	session.assert();
	const finalizer = options.finalizer;
	const lanes = definitions.map(lane);
	const pool = session.database;
	const poll = queuePoll(session, host, lanes, finalizer);
	if (isPool(pool) && typeof pool.batch === 'function') {
		// A negative scan needs no later writes. A positive scan, or a host
		// with ancestors, needs new locks because this batch has committed.
		const hint = await afterCompiled(pool, timeouts, poll.statement, poll.query);
		if (hint?.ready === false) return [];
	}

	session.assert();
	return await transact(pool, 'join', async (transaction) => {
		const taken: JobType[] = [];
		// Apply the session timeouts and lock the host in one driver write.
		// Only this second scan can authorize work in the claiming transaction.
		const scan = await afterCompiled(transaction, timeouts, poll.statement, poll.query);
		// No host row can also mean a compute path. Check ancestors in order
		// and reject a replaced or expired generation even on an empty queue.
		if (!scan) await lockHost(session.scope, transaction, host);
		else if (!scan.ready) return taken;

		// A competing claim may have filled the last slot. Count only after
		// acquiring the capacity lock, in a fresh statement snapshot.
		const registered =
			(await after(transaction, capacityLock(session.scope, host), jobs.slots(session.namespace, host.id)))!;
		let room = Math.min(options.limit, registered.limit - registered.active);
		if (room <= 0) return taken;
		const lineage = registered.compute as placement.BoundaryType[];
		const hashes = policyHashes(registered.policyHashes);
		const filter = {
			...(hashes === undefined ? {} : { policyHashes: hashes }),
			wait: options.wait ?? true,
			definitions: [...definitions],
			lineage,
			affinity: registered.affinity,
			...(finalizer === undefined ? {} : { finalizer }),
		};
		// Leaves with ready work in this host's lanes, and the tree above them. Capacity is locked only for as many
		// jobs as the leaves hold, so an idle namespace locks nothing.
		const found = await frontier(transaction, session.namespace, lanes, finalizer, room, hashes);
		if (found === undefined) return taken;
		room = Math.min(room, found.tree.root.ready);
		if (room <= 0) return taken;
		const units = await lockUnits(session.scope, transaction, lineage, room, options.wait === false);
		for (const held of units.values()) room = Math.min(room, held.length);
		if (room <= 0) return taken;
		const picks = { count: session.picks };
		taken.push(
			...await fairBatch({
				store: session.scope,
				units,
				tx: transaction,
				lanes,
				filter,
				room,
				sweep: session.fairness,
				picks,
				take: (candidate) => session.takeOne(transaction, host, candidate),
			}, found),
		);
		session.picks = picks.count;
		return taken;
	});
}

/** A committed reservation must precede every external start, including a retry after a lost response. */
async function runAllocate(session: StoreSession, claim: Claim, provider: string): Promise<string> {
	if (!provider.trim() || provider.length > 128) {
		throw new RangeError('Expected a provider name of 1 to 128 characters.');
	}
	return await session.transaction(async (transaction) => {
		await session.guard(transaction, claim);
		const saved = await one(transaction, allocations.attempt(session.namespace, claim));
		if (saved) {
			if (saved.provider !== provider || saved.stopped !== null) throw new ExecutionError('allocation_conflict');
			return saved.id;
		}
		const host = await one(
			transaction,
			hosts.lineage(session.namespace, { id: claim.hostId, generation: claim.hostGeneration }),
		);
		const owners = (host!.compute as placement.BoundaryType[]).filter((node) => node.capacity !== undefined);
		if (!owners.length) throw new ExecutionError('capacity_required');
		const units = await rows(transaction, allocations.units(session.namespace, claim));
		if (
			units.length !== owners.length ||
			owners.some((owner) => !units.some((unit) => unit.owner === capacity.node(owner.id)))
		) {
			throw new ExecutionError('capacity_busy');
		}
		const id = crypto.randomUUID();
		await exec(transaction, allocations.record(session.namespace, id, provider, claim, owners));
		await exec(transaction, allocations.reserve(session.namespace, id, claim));
		return id;
	});
}

/** Unconfirmed launches remain visible after a run is pruned or the original worker disappears. */
async function runAllocations(
	session: StoreSession,
	{ after, limit = 100 }: { after?: string; limit?: number } = {},
): Promise<readonly AllocationType[]> {
	session.assert();
	if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Expected 1 to 100 allocations.');
	const pending = await rows(session.database, allocations.pending(session.namespace, limit, after));
	return pending.map((row) => ({ ...row, created: iso(row.created) }));
}

/** The controller can finish after the worker loses its claim, even from another store view. */
async function runConfirmStopped(session: StoreSession, { id, provider, evidence }: StopType): Promise<void> {
	if (!evidence.trim() || evidence.length > 512) {
		throw new RangeError('Expected a stop receipt of 1 to 512 characters.');
	}
	await session.transaction(async (transaction) => {
		const saved = await one(transaction, allocations.receipt(session.namespace, id));
		if (!saved || saved.provider !== provider || (saved.evidence !== null && saved.evidence !== evidence)) {
			throw new ExecutionError('allocation_conflict');
		}
		if (saved.evidence !== null) return;
		await exec(transaction, allocations.stop(session.namespace, id, evidence));
		await exec(transaction, allocations.release(session.namespace, id));
	});
}
export {
	runActivate,
	runAllocate,
	runAllocations,
	runConfirmStopped,
	runLeave,
	runRegister,
	runRenewHost,
	runTake,
	runTakeBatch,
};
