import type { EffectEncoded } from '@okikio/capability/effect';
import postgresjs from 'postgres';
import type { Options, Sql } from 'postgres';
import { ExecutionError } from '@okikio/workflow';
import { decode, encode, fingerprint, ReferenceSchema } from '@okikio/workflow/execution';
import type { AdmissionType, Claim, IdentityType, OutcomeType, ReferenceType, SnapshotType } from '@okikio/workflow';
import * as sql from '@okikio/sql/postgres';
import { isClient } from '@okikio/sql/postgres/postgresjs';
import * as tables from './schema/mod.ts';
import { history, maintenance, runs } from './statements/mod.ts';
import { exec, on, one, rows, terminal, type Tx } from './queries.ts';
import { acceptQueued, checkBudget, readRun, referenceOf } from './admission.ts';
import { recordOutcome } from './finish.ts';
import type { StoreSession } from './session.ts';

/** Close this view's notification connections without closing the borrowed query pool. */
async function runDispose(session: StoreSession): Promise<void> {
	session.closed = true;
	session.deadline = undefined;
	session.polls.clear();
	const pending = [...session.subscriptions].map((close) => close());
	if (session.results) pending.push(session.results.end({ timeout: 1 }));
	await Promise.all(pending);
}

// Postgres.js itself clones these parsed options for LISTEN. Its public constructor
// type omits parsed host/port arrays, so keep this adaptation at the driver boundary.
function connection(database: Sql): Sql {
	return postgresjs({ ...database.options, max: 1, onclose() {} } as unknown as Options<Record<string, never>>);
}

/** The driver multiplexes listeners and sends UNLISTEN only after the last waiter leaves a channel. */
function onResult(session: StoreSession, ref: ReferenceType, notify: () => void): () => void {
	session.reference(ref);
	if (!session.notifications || !isClient(session.database)) return () => {};
	const listener = session.results ??= connection(session.database as Sql);
	let active = true;
	function changed() {
		if (active && !session.closed) notify();
	}
	// Start reading immediately. On connection or reconnection, check for a commit in the gap.
	const listening = listener.listen('utils_result_' + ref.id.toLowerCase(), changed, changed).catch(() => {
		if (active && !session.closed) {
			session.instrument.notice('workflow.notifications', { state: 'off', reason: 'result_listener' }, 'warning');
		}
	});
	return function detach() {
		if (!active) return;
		active = false;
		// Abort must not wait for a stalled connection. Disposal also closes all outstanding channels.
		void listening.then((subscription) => subscription?.unlisten()).catch(() => {});
	};
}

/** Own one notification connection for this subscription. Closing it also releases any reconnected session. */
async function runSubscribe(session: StoreSession, notify: () => void): Promise<() => Promise<void>> {
	session.assert();
	if (!session.notifications || !isClient(session.database)) {
		// Without LISTEN, new work waits for the worker's idle scan (pollIntervalMs). Say so once per subscription,
		// so a steady one-second delay has a visible cause.
		session.instrument.notice('workflow.notifications', {
			state: 'off',
			reason: session.notifications ? 'unsupported_client' : 'disabled',
		}, 'warning');
		return async () => {};
	}
	let active = true;
	const listener = connection(session.database as Sql);
	/** Release this subscription once, including after LISTEN reconnects. */
	const close = async () => {
		if (!active) return;
		active = false;
		session.subscriptions.delete(close);
		await listener.end({ timeout: 1 });
	};
	session.subscriptions.add(close);
	try {
		await listener.listen('utils_workflow', (namespace) => {
			if (active && namespace === session.namespace) notify();
		}, () => {
			if (active) notify();
		});
		session.assert();
		return close;
	} catch (error) {
		await close();
		throw error;
	}
}

/** Find runnable work and saved deadlines for the slots this worker can fill. */
async function runNext(session: StoreSession, options?: {
	readonly policyHashes?: readonly string[];
	readonly workflows?: readonly IdentityType[];
	readonly activities: readonly IdentityType[];
	readonly finalizers: readonly IdentityType[];
}): Promise<number | undefined> {
	session.assert();
	// Workers rebuild their arrays on each turn. Compare the actual definitions,
	// including policy restrictions, so changing a list in place also misses.
	const key = JSON.stringify([options?.workflows, options?.activities, options?.finalizers, options?.policyHashes]);
	let plan = session.deadline;
	if (plan?.key !== key) {
		const statement = maintenance.next(session.namespace, options);
		plan = { key, statement, query: sql.toQuery(statement) };
		session.deadline = plan;
	}
	// The aggregate always returns one row, even when the earliest due time is null.
	const rows = await on(session.database).run(plan.query);
	if (rows.length !== 1) throw new RangeError('Expected one workflow deadline row.');
	const found = sql.decode(plan.statement, rows[0]!);
	if (found.due === null) return undefined;
	// Round up to whole milliseconds, never below zero, as the deadline's distance from database time.
	const distance = Number(found.due.epochNanoseconds - found.now.epochNanoseconds) / 1_000_000;
	return Math.max(0, Math.ceil(distance));
}

/**
 * Read the installed revision and required schema features before declaring this store ready. No
 * migration runs implicitly.
 */
async function runCheck(session: StoreSession, signal?: AbortSignal): Promise<void> {
	session.assert();
	signal?.throwIfAborted();
	// Refuse a partially installed or incompatible schema before accepting worker readiness: the revision must match
	// and every column this revision defines must exist with its type.
	const transaction = on(session.database);
	const stored = await sql.one(transaction, tables.stored, { signal }).catch((error) => {
		signal?.throwIfAborted();
		if ((error as { code?: unknown }).code === '42P01') return undefined;
		throw error;
	});
	const found = new Set(
		(await sql.rows(transaction, tables.installed, { signal })).map((item) =>
			`${item.table}.${item.column} ${item.type}`
		),
	);
	signal?.throwIfAborted();
	if (stored?.version !== tables.revision || [...tables.expected].some((item) => !found.has(item))) {
		throw new ExecutionError('schema_version');
	}
}

/** Admit a root request or a guarded successor, optionally in the caller's own transaction. */
async function runAccept(session: StoreSession, input: AdmissionType, native?: unknown): Promise<ReferenceType> {
	session.assert();
	const work = async (transaction: Tx) => {
		const parent = input.claim === undefined ? undefined : (await session.guard(transaction, input.claim)).run;
		if (
			parent && (parent.scope !== input.scope || await fingerprint(parent.policy) !== await fingerprint(input.policy))
		) throw new ExecutionError('successor_policy');
		return await acceptQueued(session.scope, transaction, input, parent, 'successor');
	};
	return native === undefined ? await session.transaction(work) : await work(session.native(native));
}

/**
 * Read a saved run and bounded progress observations after checking its exact reference. Intended
 * success can precede required finalization.
 */
async function runGet(
	session: StoreSession,
	ref: ReferenceType,
	options: { readonly children?: boolean; readonly resultOnly?: boolean } = {},
): Promise<SnapshotType> {
	session.reference(ref);
	const run = await readRun(session.scope, session.database, ref.id);
	session.matches(run, ref);
	// Keep diagnostics on ExitError snapshots. A successful wait only returns the decoded result.
	const skip = options.resultOnly && !['failed', 'cancelled', 'blocked'].includes(run.state);
	const reports = skip
		? []
		: await rows(session.database, history.reports(session.namespace, run, options.children ?? false));
	return Object.freeze({
		ref: referenceOf(session.scope, run),
		state: run.state,
		control: run.control,
		...(run.continued_to === null ? {} : { continuedTo: referenceOf(session.scope, { ...run, id: run.continued_to }) }),
		progressTruncated: reports.length > 1000,
		progress: reports.slice(0, 1000).map((row) => {
			const occurrence = decode(row.occurrence as ReturnType<typeof encode>) as EffectEncoded;
			return {
				job: row.job,
				attempt: row.attempt,
				revision: row.revision,
				effect: occurrence,
				progress: occurrence.value,
				operation: row.path,
				run: ReferenceSchema.parse({
					id: row.run,
					namespace: session.namespace,
					scope: row.scope,
					definition: { kind: row.kind, id: row.definition, version: row.version },
				}),
			};
		}),
		epoch: run.epoch,
		...(run.outcome === null ? {} : { exit: run.outcome }),
		...(run.reason === null ? {} : { reason: run.reason }),
	});
}

/** Persist a bounded latest report under the same attempt check used for business writes. */
async function runReport(session: StoreSession, claim: Claim, effect: EffectEncoded, sequence: number): Promise<void> {
	if (!Number.isSafeInteger(sequence) || sequence < 1) throw new ExecutionError('progress_sequence');
	await session.transaction(async (transaction) => {
		const { run } = await session.guard(transaction, claim);
		const occurrence = decode(encode(effect, run.policy.limits.resultBytes)) as EffectEncoded;
		const old = await one(transaction, history.report(session.namespace, run.id, claim.jobId, occurrence.id));
		if (old && old.generation === claim.generation && old.sequence >= sequence) return;
		const saved = encode(occurrence, run.policy.limits.resultBytes);
		const bytes = new TextEncoder().encode(JSON.stringify(saved)).byteLength + occurrence.id.length * 3 + 128;
		await checkBudget(session.scope, transaction, run, bytes - (old?.bytes ?? 0));
		await exec(
			transaction,
			history.saveReport({
				namespace: session.namespace,
				run: run.id,
				job: claim.jobId,
				effect: occurrence.id,
				generation: claim.generation,
				sequence,
				attempt: claim.sequence,
				revision: crypto.randomUUID(),
				occurrence: saved,
				bytes,
			}),
		);
	});
}

/** Retain early delivery. The run lock serializes delivery, wait installation, timeout, and cancellation. */
async function runSend(
	session: StoreSession,
	ref: ReferenceType,
	event: string,
	key: string,
	value: ReturnType<typeof encode>,
): Promise<void> {
	session.reference(ref);
	if (!event.trim() || event.length > 256 || !key.trim() || key.length > 512) throw new ExecutionError('event_key');
	await session.transaction(async (transaction) => {
		const run = await readRun(session.scope, transaction, ref.id, true);
		session.matches(run, ref);
		if (run.kind !== 'workflow') throw new ExecutionError('event_binding');
		const checked = encode(decode(value), run.policy.limits.inputBytes);
		const hash = await fingerprint(checked);
		const old = await one(transaction, history.event(session.namespace, run.id, event, key));
		if (old) {
			if (old.fingerprint !== hash) throw new ExecutionError('event_conflict');
			return;
		}
		if (
			run.outcome !== null || run.continuation !== null || run.state === 'blocked' || terminal.includes(run.state)
		) throw new ExecutionError('event_closed');
		const wait = await one(transaction, history.waiting(session.namespace, run.id, event, key));
		if (wait && (wait.outcome !== null || wait.expired)) throw new ExecutionError('event_closed');
		const bytes = new TextEncoder().encode(JSON.stringify(checked)).byteLength + event.length * 3 + key.length * 3 +
			128;
		await checkBudget(session.scope, transaction, run, bytes);
		await exec(
			transaction,
			history.deliver({
				namespace: session.namespace,
				run: run.id,
				event,
				key,
				value: checked,
				fingerprint: hash,
				bytes,
			}),
		);
		if (wait) {
			const outcome: OutcomeType = {
				type: 'success',
				value: encode({ type: 'received', value: decode(checked) }, run.policy.limits.resultBytes),
			};
			if (await recordOutcome(session.scope, transaction, run, wait.path, outcome)) {
				await exec(transaction, runs.wake(session.namespace, run.id));
			}
		}
	});
}
export { onResult, runAccept, runCheck, runDispose, runGet, runNext, runReport, runSend, runSubscribe };
