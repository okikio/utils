import * as sql from '@okikio/sql/postgres';
import type { Database, Executor, Statement } from '@okikio/sql/postgres';
import * as postgres from '@okikio/sql/postgres/postgresjs';
import { EventBus } from '@okikio/observables/events';
import { observe } from '@okikio/telemetry/observe';
import * as context from '@okikio/context';
import type { Context } from '@okikio/context';
import * as codec from '@okikio/schema/codec';
import type { Contract, ContractOutput } from '@okikio/schema/codec';
import * as json from '@okikio/collection/record/json';
import { QueueCapacityError, QueueItemNotFoundError, StaleClaimError } from '@okikio/scheduler/queue';
import type { Queue, QueueClaim, QueueEventType, QueuePruneResult, QueueReference } from '@okikio/scheduler/queue';
import { policy } from '@okikio/scheduler/queue/policy';
import * as statements from './statements.ts';
import { count, type Options, PolicyConflictError, type Row, text } from './queue-values.ts';

/** Own database policy, transaction guards and local admission behind the public facade. */
class QueueSession<Input extends Contract, Output extends Contract> {
	readonly options: Options<Input, Output>;
	/** The borrowed pool behind the database port. */
	readonly database: Database;
	/** Compare the local admission contract with the policy already saved for this namespace. */
	readonly policy: ReturnType<typeof policy>;
	readonly poll: number;
	readonly maximumBytes: number;
	readonly maximumWaiters: number;
	readonly events = new EventBus<QueueEventType>();
	readonly observations: Queue<ContractOutput<Input>, ContractOutput<Output>>['events'];
	/** Stop local polling and signal driver cancellation when this view closes. */
	readonly closed = new AbortController();
	// These promises own admitted local SQL through driver settlement. Closing joins
	// them; it neither deletes saved items nor closes the borrowed connection pool.
	readonly pending = new Set<Promise<unknown>>();
	/** Once policy initialization succeeds, ordinary operations need no additional initialization query. */
	initialized = false;
	/** All callers of close join the same local shutdown. */
	closing: Promise<void> | undefined;
	/** Local claim polls count against the waiter budget until they settle. */
	waitingClaims = 0;
	/** Local result polls and claim polls share the same waiter budget. */
	waitingResults = 0;
	constructor(options: Options<Input, Output>) {
		this.observations = observe(this.events, { onError: options.onObserverError });
		text(options.namespace, 'queue namespace', 128);
		text(options.contract, 'queue contract', 256);
		this.options = Object.freeze({ ...options });
		this.database = postgres.toDatabase(options.database);
		this.policy = policy(options);
		this.poll = count(options.pollMilliseconds ?? 100, 'poll milliseconds', 60_000);
		this.maximumBytes = count(options.maximumBytes ?? 1_048_576, 'maximum bytes', 16_777_216);
		this.maximumWaiters = count(options.maximumWaiters ?? 1000, 'maximum waiters', 100_000);
	}

	/** Join every admitted operation even when cancellation races with database completion. */
	perform<Value>(ctx: Context | undefined, action: (signal: AbortSignal) => Promise<Value>): Promise<Value> {
		if (ctx !== undefined) {
			try {
				context.check(ctx);
			} catch (error) {
				return Promise.reject(error);
			}
		}
		if (this.closed.signal.aborted) return Promise.reject(this.closed.signal.reason);
		const signal = ctx === undefined ? this.closed.signal : AbortSignal.any([ctx.signal, this.closed.signal]);
		const pending = (async () => {
			await this.initialize(signal);
			signal.throwIfAborted();
			return await action(signal);
		})();
		this.pending.add(pending);
		return pending.finally(() => {
			this.pending.delete(pending);
		});
	}

	/**
	 * Cache only completed policy validation. Racing first callers each own their cancellable
	 * queries, so one aborted caller neither strands initialization nor cancels another caller.
	 */
	async initialize(signal: AbortSignal): Promise<void> {
		if (this.initialized) return;
		await this.run(
			this.database,
			statements.addPolicy({
				namespace: this.options.namespace,
				contract: this.options.contract,
				capacity: this.policy.capacity,
				retained: this.policy.retention.limit,
				ttl: this.policy.retention.milliseconds,
			}),
			signal,
		);
		const row = (await this.one(this.database, statements.policy(this.options.namespace), signal))!;
		if (
			row.contract !== this.options.contract || row.capacity !== this.policy.capacity ||
			row.retained !== this.policy.retention.limit || row.ttl !== this.policy.retention.milliseconds
		) throw new PolicyConflictError(this.options.namespace);
		this.initialized = true;
	}

	/**
	 * Cancellation observed during an application decoder must reject before COMMIT.
	 * Once COMMIT starts, its driver result remains authoritative and is joined by close().
	 * READ COMMITTED gives statements after a policy-lock wait the preceding owner's
	 * committed rows, independently of the borrowed pool's application defaults.
	 */
	async transaction<Value>(signal: AbortSignal, action: (tx: Executor) => Promise<Value>): Promise<Value> {
		signal.throwIfAborted();
		return await this.database.begin(async (tx) => {
			signal.throwIfAborted();
			const value = await action(tx);
			signal.throwIfAborted();
			return value;
		}, { isolation: 'read committed' });
	}

	/**
	 * Serialize admission and terminal retention within one namespace. Acquire this
	 * before item locks so competing terminal transactions cannot invert lock order.
	 * Claim, retry and renewal do not change retained history and need no policy lock.
	 */
	async lockPolicy(tx: Executor, signal: AbortSignal): Promise<void> {
		await this.run(tx, statements.policy(this.options.namespace, true), signal);
	}

	/**
	 * Acquire the exact row before evaluating the live lease in the following UPDATE.
	 * PostgreSQL can evaluate a volatile WHERE predicate before waiting for a row lock;
	 * a separate locked statement makes the subsequent expiry check use the time after that wait.
	 */
	async lockClaim(tx: Executor, claim: QueueClaim<ContractOutput<Input>>, signal: AbortSignal): Promise<void> {
		this.fenced(await this.rows(tx, statements.lockItem(this.options.namespace, claim.itemId), signal), claim);
	}

	/**
	 * Run a statement and decode its rows. An abort cancels the running query and rejects with the abort reason; the
	 * owning operation still joins it before it releases capacity.
	 */
	rows<Row>(database: Executor, statement: Statement<Row>, signal: AbortSignal): Promise<Row[]> {
		return sql.rows(database, statement, { signal });
	}

	/** Run a statement and return its one row, if any. */
	one<Row>(database: Executor, statement: Statement<Row>, signal: AbortSignal): Promise<Row | undefined> {
		return sql.one(database, statement, { signal });
	}

	/** Run a statement and ignore its rows. */
	run(database: Executor, statement: Statement<unknown>, signal: AbortSignal): Promise<void> {
		return sql.execute(database, statement, { signal });
	}

	/** Reject an admission when the namespace already holds its capacity of active items. */
	async admit(tx: Executor, signal: AbortSignal): Promise<void> {
		const active = (await this.one(tx, statements.occupied(this.options.namespace), signal))!.count;
		if (active >= this.policy.capacity) throw new QueueCapacityError(this.policy.capacity);
	}

	/** Convert persisted input after validating exact claim fields. */
	async claimValue(row: Row): Promise<QueueClaim<ContractOutput<Input>>> {
		// The schema's claim check guarantees these fields together for a claimed row.
		if (row.claim === null || row.owner === null || row.claimed === null || row.expires === null) {
			throw new TypeError('Invalid saved queue claim.');
		}
		return Object.freeze({
			id: row.claim,
			itemId: row.id,
			owner: row.owner,
			value: await codec.read(this.options.input, row.input),
			attempt: count(row.attempt, 'stored attempt'),
			claimedAt: row.claimed,
			expiresAt: row.expires,
		});
	}

	/** Find one stable identity and compute eligibility using the database clock. */
	async item(
		ref: QueueReference,
		signal: AbortSignal,
		cancellation: 'cancel-query' | 'join-read' = 'cancel-query',
	): Promise<Row & { readonly claimable: boolean }> {
		const statement = statements.item(this.options.namespace, ref.id);
		signal.throwIfAborted();
		// A PostgreSQL CancelRequest addresses a backend, not a statement. A late
		// cancel from a finished read can hit the next claim on the borrowed pool.
		// Finish this read before releasing the result waiter slot; sleep remains abortable.
		const row = cancellation === 'join-read'
			? await sql.one(this.database, statement)
			: await this.one(this.database, statement, signal);
		signal.throwIfAborted();
		if (!row) throw new QueueItemNotFoundError(ref.id);
		return row;
	}

	/** Commit terminal data and retention in the same transaction. */
	async finish(
		claim: QueueClaim<ContractOutput<Input>>,
		result: { state: 'completed'; output: unknown } | { state: 'failed'; failure: unknown },
		signal: AbortSignal,
	): Promise<void> {
		await this.transaction(signal, async (tx) => {
			await this.lockPolicy(tx, signal);
			await this.lockClaim(tx, claim, signal);
			const rows = await this.rows(tx, statements.finish(this.options.namespace, claim, result), signal);
			this.fenced(rows, claim);
			await this.prune(tx, 1000, signal);
		});
	}

	/** Zero changed rows means the caller no longer owns the live claim. */
	fenced(rows: readonly unknown[], claim: QueueClaim<ContractOutput<Input>>): void {
		if (rows.length === 0) throw new StaleClaimError(claim.itemId, claim.id);
	}

	/**
	 * Delete old terminal records under the namespace policy lock. The next statement
	 * sees earlier terminal commits; concurrent completions cannot each prune an
	 * incomplete snapshot. External row locks are skipped and reported through `more`.
	 */
	async prune(tx: Executor, limit: number, signal: AbortSignal): Promise<QueuePruneResult> {
		const retention = { retained: this.policy.retention.limit, ttl: this.policy.retention.milliseconds };
		const rows = await this.rows(tx, statements.prune(this.options.namespace, retention, limit), signal);
		const remaining = (await this.one(tx, statements.more(this.options.namespace, retention), signal))!;
		return Object.freeze({ deleted: rows.length, more: remaining.more });
	}

	/** Observers cannot change a committed transition or turn success into an ambiguous retry. */
	emit(event: QueueEventType): void {
		try {
			this.events.emit(Object.freeze(event));
		} catch { /* Observation is best effort; saved state is authoritative. */ }
	}

	/** Copy inert JSON and reject oversized payloads before any state is accepted. */
	json(value: unknown): unknown {
		const copied = json.copy(value, { maximumDepth: 64, maximumNodes: 100_000 });
		const encoded = JSON.stringify(copied);
		if (new TextEncoder().encode(encoded).byteLength > this.maximumBytes) {
			throw new RangeError('Queue payload exceeds maximumBytes.');
		}
		return copied;
	}

	/** Bound polling pressure independently of shared active-item capacity. */
	admitWait(kind: 'claims' | 'results'): void {
		if (this.waitingClaims + this.waitingResults >= this.maximumWaiters) {
			throw new QueueCapacityError(this.maximumWaiters);
		}
		if (kind === 'claims') this.waitingClaims += 1;
		else this.waitingResults += 1;
	}
}
export { QueueSession };
