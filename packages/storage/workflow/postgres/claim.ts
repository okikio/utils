/**
 * The fair order of a claim batch. The batch still takes each job under its run lock and checks capacity as before;
 * this module selects each leaf, assigns the reserved capacity and saves what each take costs the tree.
 *
 * ```text
 * ready leaves ──► tree of their nodes ──► choose a leaf ──► read jobs for open slots ──► take one
 *                                              ▲                                          │
 *                                              └──── charge its path, or mark it exhausted ◄┘
 * every 16th pick: take the oldest job that waited longer than the age limit, from any leaf
 * at the end: add each touched node's pass change, in path order
 * ```
 *
 * @module
 */
import { holdUnits, type StoreScopeType, type UnitsType } from './admission.ts';
import type { JobType } from '@okikio/workflow';
import { partition } from '@okikio/workflow';
import { claim, jobs, runs, scopes } from './statements/mod.ts';
import { prefixes } from './fairness.ts';
import * as fair from '@okikio/scheduler/fair';
import { exec, one, rows, type Tx } from './queries.ts';
import { lineage, paths, Tree } from './pick.ts';

/** One candidate row of `jobs.candidates`. */
export type CandidateType = Awaited<ReturnType<typeof readCandidates>>[number];

/** What a fair batch needs from the store's claim. */
export interface FairBatchType {
	readonly store: StoreScopeType;
	/** Free capacity already locked by this transaction in ancestor order. */
	readonly units: UnitsType;
	readonly tx: Tx;
	/** Lanes of the host's definitions, as `<kind>:<id>@<version>`. */
	readonly lanes: readonly string[];
	/** The candidate filter of this host: definitions, lineage, affinity and finalizer. */
	readonly filter: Omit<Parameters<typeof jobs.candidates>[1], 'leaf' | 'before' | 'limit'>;
	/** Jobs to take at most. */
	readonly room: number;
	/** Age sweep settings. */
	readonly sweep: { readonly every: number; readonly ageLimitMs: number };
	/** Picks the store view made before this batch; advanced by this batch. */
	readonly picks: { count: number };
	/** Take one candidate under its run lock, or return `undefined` when it cannot run now. */
	readonly take: (candidate: CandidateType) => Promise<JobType | undefined>;
}

function readCandidates(tx: Tx, namespace: string, filter: Parameters<typeof jobs.candidates>[1]) {
	return rows(tx, jobs.candidates(namespace, filter));
}

/** The leaves with ready work and the tree above them, or `undefined` when no leaf has ready work. */
export async function frontier(
	tx: Tx,
	namespace: string,
	lanes: readonly string[],
	finalizer: boolean | undefined,
): Promise<Tree | undefined> {
	const ready = await rows(tx, claim.ready(namespace, lanes, finalizer));
	if (ready.length === 0) return undefined;
	const { nodes, scopes } = paths(ready.map((entry) => entry.leaf));
	const states = await rows(tx, claim.states(namespace, nodes));
	const weights = scopes.length === 0 ? [] : await rows(tx, claim.weights(namespace, scopes));
	return new Tree(ready, states, new Map(weights.map((row) => [row.path, row.weight])));
}

/**
 * Take up to `room` jobs in fair order from `tree`, then write the pass changes. Returns the jobs taken. A leaf whose
 * jobs this host cannot take now (another host holds their runs, a session is busy, the location does not match) is
 * marked exhausted for this batch, so the walk moves on to the next leaf.
 *
 * Each leaf's candidates are read once, as many as the batch can still use, and taken in order. A leaf is read again
 * only when its list runs out, so a batch of 16 from one leaf costs one candidate query, not 16.
 */
export async function fairBatch(batch: FairBatchType, tree: Tree): Promise<JobType[]> {
	const { tx, store, filter, sweep } = batch;
	const { namespace } = store;
	const taken: JobType[] = [];
	/** Jobs this batch took or tried, so a later read of the same leaf skips them. */
	const tried = new Set<string>();
	/** Unread candidates of each leaf, oldest first. */
	const queued = new Map<string, CandidateType[]>();
	/** Jobs taken, by the cost charged for them, saved in one statement per cost at the end. */
	const charged = new Map<number, string[]>();
	const charge = (leaf: string | null, cost: number, id: string, head?: number) => {
		const node = leaf === null ? undefined : tree.nodes.get(`${leaf}/.`);
		if (node !== undefined) tree.charge(node, cost, head);
		charged.set(cost, [...charged.get(cost) ?? [], id]);
	};
	/** The next untried candidate of a leaf, reading the leaf again when its list is empty. */
	const next = async (leaf: string): Promise<CandidateType | undefined> => {
		let list = queued.get(leaf) ?? [];
		if (list.length === 0) {
			// The query locks every returned run until commit. A successful take already removed that job from
			// the ready set. Only failed attempts can reappear and need extra space in the next read.
			const failed = tried.size - taken.length;
			const limit = Math.min(64, batch.room - taken.length + failed);
			list = (await readCandidates(tx, namespace, { ...filter, leaf, limit })).filter((row) => !tried.has(row.id));
		}
		const candidate = list.shift();
		queued.set(leaf, list);
		if (candidate !== undefined) tried.add(candidate.id);
		return candidate;
	};
	while (taken.length < batch.room) {
		batch.picks.count += 1;
		if (sweep.every > 0 && batch.picks.count % sweep.every === 0) {
			const old = await readCandidates(tx, namespace, {
				...filter,
				before: Date.now() - sweep.ageLimitMs,
				limit: 4,
			});
			let swept: JobType | undefined;
			for (const candidate of old) {
				if (tried.has(candidate.id)) continue;
				tried.add(candidate.id);
				swept = await batch.take(candidate);
				if (swept === undefined) continue;
				taken.push(swept);
				charge(candidate.leaf, candidate.cost, candidate.id);
				break;
			}
			if (swept !== undefined) continue;
		}
		const node = tree.choose();
		if (node === undefined) break;
		let job: JobType | undefined, candidate: CandidateType | undefined;
		for (let attempt = 0; attempt < 4 && job === undefined; attempt++) {
			candidate = await next(node.leaf!);
			if (candidate === undefined) break;
			job = await batch.take(candidate);
			// A failed take can mean the read is stale (a session borrow this batch took, a run another host locked since):
			// read the leaf again, which leaves those jobs out.
			if (job === undefined) queued.delete(node.leaf!);
		}
		if (job === undefined) {
			tree.exhaust(node);
			continue;
		}
		taken.push(job);
		charge(candidate!.leaf, candidate!.cost, candidate!.id, queued.get(node.leaf!)?.[0]?.head);
	}
	for (const [cost, ids] of charged) await exec(tx, claim.charged(namespace, ids, cost));
	// Persist the units we already locked before updating shared stride rows. Otherwise every host
	// waiting on the same band waits for all capacity writes in this batch too.
	await holdUnits(store, tx, batch.units, taken.map((job) => job.claim));
	for (const change of tree.changes()) await exec(tx, claim.charge(namespace, change.path, change));
	return taken;
}

/** Add `cost` units to the pass of every node above `leaf`, in path order so it cannot deadlock with a claim. */
async function adjust(tx: Tx, namespace: string, leaf: string, cost: number): Promise<void> {
	if (cost === 0) return;
	const scopes = paths([leaf]).scopes;
	const weights = scopes.length === 0 ? [] : await rows(tx, claim.weights(namespace, scopes));
	const nodes = lineage(leaf, new Map(weights.map((row) => [row.path, row.weight])));
	nodes.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
	for (const node of nodes) await exec(tx, claim.correct(namespace, node.path, fair.step(cost, node.weight)));
}

/**
 * Correct the charge of a settled job toward the time it really held its units. `expected` keeps the moving average
 * held time per lane for this store view. The correction is bounded (see `@okikio/scheduler/fair` `correct()`), so
 * one slow job cannot freeze its tenant.
 */
export async function settle(
	tx: Tx,
	namespace: string,
	job: {
		readonly id: string;
		readonly generation: number;
		readonly leaf: string | null;
		readonly lane: string | null;
		readonly charged: number | null;
	},
	expected: Map<string, number>,
): Promise<void> {
	if (job.leaf === null || job.charged === null) return;
	const ms = (await one(tx, claim.held(namespace, job.id, job.generation)))?.ms;
	if (ms === undefined || ms === null) return;
	const group = job.lane ?? '';
	const delta = fair.correct(job.charged, ms, expected.get(group) ?? ms);
	expected.set(group, fair.average(expected.get(group), ms));
	await adjust(tx, namespace, job.leaf, delta);
}

/**
 * Return the charge of a lost claim whose job is ready again, so the job's next claim is its only charge. A lost claim
 * whose job ends or blocks keeps its charge.
 */
export async function refund(tx: Tx, namespace: string, job: string): Promise<void> {
	const row = await one(tx, claim.status(namespace, job));
	if (row === undefined || row.state !== 'ready' || row.leaf === null || row.charged === null) return;
	await adjust(tx, namespace, row.leaf, -row.charged);
	await exec(tx, claim.charged(namespace, [job], null));
}

/**
 * The next workflow run to activate, in fair order, locked for this transaction; `undefined` when none can run now.
 * Ready runs are grouped by scope and band like jobs: the band is the larger of the run's priority and the top band of
 * its scope. Activations charge cost 1 to `apass`, the activation pass of each node on the path.
 *
 * Node rows keep no activation `vtime`. A node that comes back from idle starts at the smallest pass among its
 * siblings that have ready runs, so it gets its share at once with no saved credit.
 */
export async function nextRun(tx: Tx, namespace: string, definitions: readonly unknown[]) {
	const groups = await rows(tx, runs.readyScopes(namespace, definitions));
	if (groups.length === 0) return undefined;
	const all = new Set(groups.flatMap((group) => prefixes(group.scope)));
	const tops = new Map((await rows(tx, claim.bands(namespace, [...all]))).map((row) => [row.path, row.band!]));
	const leaves = new Map<string, { scope: string; priorities: number[]; head: number; ready: number }>();
	for (const group of groups) {
		const top = Math.max(...prefixes(group.scope).map((path) => tops.get(path) ?? 0));
		const leaf = `band:${Math.max(group.priority, top === 0 ? partition.DefaultBand : top)}/${group.scope}`;
		const entry = leaves.get(leaf) ?? { scope: group.scope, priorities: [], head: Infinity, ready: 0 };
		entry.priorities.push(group.priority);
		entry.head = Math.min(entry.head, group.head);
		entry.ready += group.ready;
		leaves.set(leaf, entry);
	}
	const found = paths([...leaves.keys()]);
	const states = await rows(tx, claim.activations(namespace, found.nodes));
	const weights = found.scopes.length === 0 ? [] : await rows(tx, claim.weights(namespace, found.scopes));
	const tree = new Tree(
		[...leaves].map(([leaf, entry]) => ({ leaf, head: entry.head, ready: entry.ready })),
		states,
		new Map(weights.map((row) => [row.path, row.weight])),
	);
	tree.level();
	for (let node = tree.choose(); node !== undefined; node = tree.choose()) {
		const entry = leaves.get(node.leaf!)!;
		const run = await one(tx, runs.ready(namespace, definitions, entry));
		if (run === undefined) {
			tree.exhaust(node);
			continue;
		}
		// Save the leaf's nodes first: a run's first activation can come before any of its jobs saved them.
		await exec(tx, scopes.ensure(namespace, scopes.nodes(claim.queue(node.leaf!))));
		tree.charge(node, 1);
		for (const change of tree.changes()) {
			if (change.pass !== 0) await exec(tx, claim.activate(namespace, change.path, change.pass));
		}
		return run;
	}
	return undefined;
}
