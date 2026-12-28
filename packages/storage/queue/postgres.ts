/**
 * Lease work through a borrowed Postgres.js pool, or any client behind the `@okikio/sql` database port.
 * Construction starts no SQL.
 * Apply migrate() explicitly, then open matching contracts and limits on each host.
 * Database time owns leases; local clocks control only polling. Closing a view joins
 * its requests and leaves saved work and the caller's pool intact.
 * @module
 */
import { QueueSession } from './session.ts';
import { count, integer, type Options, readFailure, terminal, text } from './queue-values.ts';
import type { Temporal } from '@okikio/duration/temporal';
import * as sql from '@okikio/sql/postgres';
import type { Database } from '@okikio/sql/postgres';
import * as postgres from '@okikio/sql/postgres/postgresjs';
import type { Pool } from '@okikio/sql/postgres/postgresjs';
import { EventBus } from '@okikio/observables/events';
import type { Context } from '@okikio/context';
import * as codec from '@okikio/schema/codec';
import type { Contract, ContractOutput } from '@okikio/schema/codec';
import * as fault from '@okikio/result/fault';
import type { Encoded as EncodedFailure } from '@okikio/result/failure';
import {
	QueueClosedError,
	QueueItemCancelledError,
	QueueItemFailedError,
	QueueItemNotFoundError,
	StaleClaimError,
} from '@okikio/scheduler/queue';
import type {
	Queue,
	QueueAddOptions,
	QueueClaim,
	QueueClaimOptions,
	QueueEventType,
	QueueInspectOptions,
	QueuePageType,
	QueuePruneOptions,
	QueuePruneResult,
	QueueRedriveOptions,
	QueueReference,
	QueueRetryOptions,
	QueueStateType,
	QueueStats,
} from '@okikio/scheduler/queue';
import { cursor, elapsed, inspection, position, pruneLimit } from '@okikio/scheduler/queue/policy';
import * as tables from './schema.ts';
import * as statements from './statements.ts';

/** Apply the queue schema atomically. Future revisions reject before any schema changes. */
export async function migrate(options: { readonly database: Pool | Database }): Promise<void> {
	await postgres.toDatabase(options.database).begin(async (transaction) => {
		await sql.execute(transaction, tables.migrationLock);
		for (const statement of tables.prepare) await sql.execute(transaction, statement);
		const stored = (await sql.one(transaction, tables.stored))?.revision;
		if (stored === undefined || !tables.supported.includes(stored)) {
			throw new Error('Unsupported persistent queue schema revision.');
		}
		for (const statement of tables.install) await sql.execute(transaction, statement);
	}, { isolation: 'read committed' });
}

/**
 * Create a queue view without acquiring a connection. The first operation verifies
 * the shared namespace policy. Codecs must declare both persistence directions.
 */
export function open<const Input extends Contract, const Output extends Contract>(
	options: Options<Input, Output>,
): Queue<ContractOutput<Input>, ContractOutput<Output>> {
	codec.input(options.input);
	codec.output(options.input);
	codec.input(options.output);
	codec.output(options.output);
	return new PostgresQueue(options);
}

/** Mutable local ownership is separate from database-owned claims and terminal records. */
class PostgresQueue<Input extends Contract, Output extends Contract>
	implements Queue<ContractOutput<Input>, ContractOutput<Output>> {
	readonly #ownerState: QueueSession<Input, Output>;
	constructor(options: Options<Input, Output>) {
		this.#ownerState = new QueueSession<Input, Output>(options);
	}

	/** Local observations follow commit. They are not a persisted event feed. */
	get events(): EventBus<QueueEventType>['events'] {
		return this.#ownerState.observations;
	}

	/** Encode before acquiring the admission lock; duplicate keys retain their original item. */
	add(ctx: Context, input: ContractOutput<Input>, options: QueueAddOptions = {}): Promise<QueueReference> {
		return this.#ownerState.perform(ctx, async (signal) => {
			const key = options.key;
			if (key !== undefined) text(key, 'queue key', 512);
			const priority = integer(options.priority ?? 0, 'queue priority');
			const value = this.#ownerState.json(await codec.write(this.#ownerState.options.input, input));
			const admitted = await this.#ownerState.transaction(signal, async (transaction) => {
				await this.#ownerState.lockPolicy(transaction, signal);
				await this.#ownerState.prune(transaction, 1000, signal);
				if (key !== undefined) {
					const prior = await this.#ownerState.one(
						transaction,
						statements.keyed(this.#ownerState.options.namespace, key),
						signal,
					);
					if (prior) return { ref: Object.freeze({ id: prior.id }), added: false };
				}
				await this.#ownerState.admit(transaction, signal);
				const id = crypto.randomUUID();
				await this.#ownerState.run(
					transaction,
					statements.add({
						namespace: this.#ownerState.options.namespace,
						id,
						key: key ?? null,
						input: value,
						priority,
						...(options.availableAt === undefined ? {} : { available: options.availableAt }),
					}),
					signal,
				);
				return { ref: Object.freeze({ id }), added: true };
			});
			if (admitted.added) {
				this.#ownerState.emit({ type: 'added', itemId: admitted.ref.id, ...(key === undefined ? {} : { key }) });
			}
			return admitted.ref;
		});
	}

	/** Inspect admission-order metadata through an indexed finite watermark, without decoding payloads. */
	inspect(options: QueueInspectOptions): Promise<QueuePageType> {
		inspection(options);
		const identity = JSON.stringify([
			'postgres',
			this.#ownerState.options.namespace,
			this.#ownerState.options.contract,
		]);
		const parsed = options.cursor === undefined ? undefined : position(options.cursor, identity, options.state);
		return this.#ownerState.perform(undefined, async (signal) => {
			const through = parsed?.[1] ??
				(await this.#ownerState.one(
					this.#ownerState.database,
					statements.last(this.#ownerState.options.namespace),
					signal,
				))!.last;
			let after = parsed?.[0] ?? 0n;
			const rows = await this.#ownerState.rows(
				this.#ownerState.database,
				statements.page(this.#ownerState.options.namespace, after, through, options.maximumScanned),
				signal,
			);
			const entries = [];
			let scanned = 0;
			for (const row of rows) {
				after = row.sequence;
				scanned++;
				const state: QueueStateType = row.state;
				if (options.state === undefined || state === options.state) {
					entries.push(
						Object.freeze({
							id: row.id,
							state,
							priority: row.priority,
							attempt: row.attempt,
							...(row.redriven_from === null ? {} : { redrivenFrom: row.redriven_from }),
						}),
					);
				}
				if (entries.length === options.limit) break;
			}
			// Fewer SQL rows means the remaining watermark range consists only of pruned holes.
			if (entries.length < options.limit && scanned === rows.length && rows.length < options.maximumScanned) {
				after = through;
			}
			return Object.freeze({
				entries: Object.freeze(entries),
				scanned,
				...(after < through ? { cursor: cursor(identity, options.state, String(after), String(through)) } : {}),
			});
		});
	}

	/** Serialize copy/deduplication/capacity under the namespace policy lock. The source remains terminal. */
	redrive(ctx: Context, ref: QueueReference, options: QueueRedriveOptions): Promise<QueueReference> {
		return this.#ownerState.perform(ctx, async (signal) => {
			text(options.key, 'redrive key', 512);
			const admitted = await this.#ownerState.transaction(signal, async (transaction) => {
				await this.#ownerState.lockPolicy(transaction, signal);
				const source = await this.#ownerState.one(
					transaction,
					statements.item(this.#ownerState.options.namespace, ref.id),
					signal,
				);
				if (!source) throw new QueueItemNotFoundError(ref.id);
				if (source.state !== 'failed' && source.state !== 'cancelled') {
					throw new TypeError('Redrive requires a retained failed or cancelled item.');
				}
				const prior = await this.#ownerState.one(
					transaction,
					statements.keyed(this.#ownerState.options.namespace, options.key),
					signal,
				);
				if (prior) {
					if (prior.redriven_from !== ref.id) throw new TypeError('Redrive key belongs to another logical item.');
					return { ref: Object.freeze({ id: prior.id }), added: false };
				}
				await this.#ownerState.admit(transaction, signal);
				const id = crypto.randomUUID();
				await this.#ownerState.run(
					transaction,
					statements.redrive(this.#ownerState.options.namespace, ref.id, id, options.key),
					signal,
				);
				return { ref: Object.freeze({ id }), added: true };
			});
			if (admitted.added) this.#ownerState.emit({ type: 'added', itemId: admitted.ref.id, key: options.key });
			return admitted.ref;
		});
	}

	/** Claim independent rows with SKIP LOCKED; decoding failure rolls the claim back. */
	claim(ctx: Context, options: QueueClaimOptions = {}): Promise<readonly QueueClaim<ContractOutput<Input>>[]> {
		return this.#ownerState.perform(ctx, async (signal) => {
			const owner = options.owner ?? ctx.id;
			text(owner, 'claim owner', 512);
			const limit = count(options.limit ?? 1, 'claim limit', 1000);
			if (options.ref !== undefined && limit !== 1) throw new TypeError('A specific queue ref claim limit must be 1.');
			const lease = elapsed(options.duration ?? { seconds: 30 }, 'claim duration');
			if (options.wait) this.#ownerState.admitWait('claims');
			try {
				while (true) {
					const claims = await this.#ownerState.transaction(signal, async (transaction) => {
						const rows = await this.#ownerState.rows(
							transaction,
							statements.claim({
								namespace: this.#ownerState.options.namespace,
								...(options.ref === undefined ? {} : { ref: options.ref.id }),
								limit,
								owner,
								lease,
							}),
							signal,
						);
						// UPDATE RETURNING has no ordering guarantee, so restore the public priority/FIFO order.
						rows.sort((a, b) => b.priority - a.priority || (a.sequence < b.sequence ? -1 : 1));
						const claims: QueueClaim<ContractOutput<Input>>[] = [];
						for (const row of rows) claims.push(await this.#ownerState.claimValue(row));
						return Object.freeze(claims);
					}) as readonly QueueClaim<ContractOutput<Input>>[];
					if (claims.length) {
						for (const claim of claims) {
							this.#ownerState.emit({
								type: 'claimed',
								itemId: claim.itemId,
								claimId: claim.id,
								owner: claim.owner,
								attempt: claim.attempt,
							});
						}
						return claims;
					}
					if (options.ref !== undefined) {
						const row = await this.#ownerState.item(options.ref, signal);
						if (terminal(row)) return Object.freeze([]);
					}
					if (!options.wait) return Object.freeze([]);
					await ctx.clock.sleep(this.#ownerState.poll, signal);
				}
			} finally {
				if (options.wait) this.#ownerState.waitingClaims -= 1;
			}
		});
	}

	/** Observe eligibility without reserving a scarce worker or taking a claim. */
	wait(ctx: Context, ref: QueueReference): Promise<'claimable' | 'terminal'> {
		return this.#ownerState.perform(ctx, async (signal) => {
			this.#ownerState.admitWait('claims');
			try {
				while (true) {
					const row = await this.#ownerState.item(ref, signal);
					if (terminal(row)) return 'terminal';
					if (row.claimable === true) return 'claimable';
					await ctx.clock.sleep(this.#ownerState.poll, signal);
				}
			} finally {
				this.#ownerState.waitingClaims -= 1;
			}
		});
	}

	/** Encode the output once and commit it only for the still-live exact claim. */
	complete(ctx: Context, claim: QueueClaim<ContractOutput<Input>>, output: ContractOutput<Output>): Promise<void> {
		return this.#ownerState.perform(ctx, async (signal) => {
			const encoded = this.#ownerState.json(await codec.write(this.#ownerState.options.output, output));
			await this.#ownerState.finish(claim, { state: 'completed', output: encoded }, signal);
			this.#ownerState.emit({ type: 'completed', itemId: claim.itemId, claimId: claim.id });
		});
	}

	/** Declared failures retain their identity and bounded JSON data. */
	fail(ctx: Context, claim: QueueClaim<ContractOutput<Input>>, failure: EncodedFailure): Promise<void> {
		return this.#ownerState.perform(ctx, async (signal) => {
			text(failure.id, 'failure id', 512);
			if (typeof failure.message !== 'string') throw new TypeError('Failure message must be text.');
			const encoded = this.#ownerState.json(failure);
			await this.#ownerState.finish(claim, { state: 'failed', failure: encoded }, signal);
			this.#ownerState.emit({ type: 'failed', itemId: claim.itemId, claimId: claim.id, failureId: failure.id });
		});
	}

	/** Retry keeps stable item identity while discarding the previous claim authority. */
	retry(ctx: Context, claim: QueueClaim<ContractOutput<Input>>, options: QueueRetryOptions = {}): Promise<void> {
		return this.#ownerState.perform(ctx, async (signal) => {
			if (options.availableAt !== undefined && options.delay !== undefined) {
				throw new TypeError('Retry accepts availableAt or delay, not both.');
			}
			const delay = elapsed(options.delay ?? { milliseconds: 0 }, 'retry delay', true);
			const priority = options.priority === undefined ? undefined : integer(options.priority, 'queue priority');
			const rows = await this.#ownerState.transaction(signal, async (transaction) => {
				await this.#ownerState.lockClaim(transaction, claim, signal);
				const rows = await this.#ownerState.rows(
					transaction,
					statements.retry(this.#ownerState.options.namespace, claim, {
						delay,
						...(options.availableAt === undefined ? {} : { available: options.availableAt }),
						...(priority === undefined ? {} : { priority }),
					}),
					signal,
				);
				this.#ownerState.fenced(rows, claim);
				return rows;
			});
			this.#ownerState.emit({
				type: 'retried',
				itemId: claim.itemId,
				claimId: claim.id,
				availableAt: rows[0]!.available.toString(),
			});
		});
	}

	/** Producer references can cancel work; consumer claims must still hold the live lease. */
	cancel(ctx: Context, owner: QueueReference | QueueClaim<ContractOutput<Input>>, reason?: unknown): Promise<void> {
		return this.#ownerState.perform(ctx, async (signal) => {
			const message = reason === undefined ? null : fault.message(reason).slice(0, 2048);
			const claim = 'itemId' in owner ? owner : undefined;
			const id = claim?.itemId ?? owner.id;
			const changed = await this.#ownerState.transaction(signal, async (transaction) => {
				await this.#ownerState.lockPolicy(transaction, signal);
				if (claim !== undefined) await this.#ownerState.lockClaim(transaction, claim, signal);
				const rows = await this.#ownerState.rows(
					transaction,
					statements.cancel(this.#ownerState.options.namespace, id, message, claim),
					signal,
				);
				if (!rows.length) {
					if (claim !== undefined) throw new StaleClaimError(id, claim.id);
					const prior = await this.#ownerState.one(
						transaction,
						statements.exists(this.#ownerState.options.namespace, id),
						signal,
					);
					if (!prior) throw new QueueItemNotFoundError(id);
				}
				await this.#ownerState.prune(transaction, 1000, signal);
				return rows.length > 0;
			});
			if (changed) this.#ownerState.emit({ type: 'cancelled', itemId: id });
		});
	}

	/** Read committed results. Retention can remove old references and deduplication keys. */
	result(ctx: Context, ref: QueueReference): Promise<ContractOutput<Output>> {
		return this.#ownerState.perform(ctx, async (signal) => {
			this.#ownerState.admitWait('results');
			try {
				while (true) {
					const row = await this.#ownerState.item(ref, signal, 'join-read');
					if (row.state === 'completed') return await codec.read(this.#ownerState.options.output, row.output);
					if (row.state === 'failed') throw new QueueItemFailedError(ref.id, readFailure(row.failure));
					if (row.state === 'cancelled') throw new QueueItemCancelledError(ref.id, row.cancellation);
					await ctx.clock.sleep(this.#ownerState.poll, signal);
				}
			} finally {
				this.#ownerState.waitingResults -= 1;
			}
		});
	}

	/** Renewal uses the database clock and cannot revive an expired or replaced claim. */
	renew(
		ctx: Context,
		claim: QueueClaim<ContractOutput<Input>>,
		duration: Temporal.Duration | Temporal.DurationLike | string,
	): Promise<QueueClaim<ContractOutput<Input>>> {
		return this.#ownerState.perform(ctx, async (signal) => {
			const milliseconds = elapsed(duration, 'renewal duration');
			const renewed = await this.#ownerState.transaction(signal, async (transaction) => {
				await this.#ownerState.lockClaim(transaction, claim, signal);
				const rows = await this.#ownerState.rows(
					transaction,
					statements.renew(this.#ownerState.options.namespace, claim, milliseconds),
					signal,
				);
				this.#ownerState.fenced(rows, claim);
				return await this.#ownerState.claimValue(rows[0]!);
			});
			this.#ownerState.emit({
				type: 'renewed',
				itemId: claim.itemId,
				claimId: claim.id,
				expiresAt: renewed.expiresAt.toString(),
			});
			return renewed;
		});
	}

	/** Shared occupancy counts treat expired claims as eligible queued work. */
	stats(): Promise<QueueStats> {
		return this.#ownerState.perform(undefined, async (signal) => {
			const row = (await this.#ownerState.one(
				this.#ownerState.database,
				statements.stats(this.#ownerState.options.namespace),
				signal,
			))!;
			return Object.freeze({
				queued: row.queued,
				claimed: row.claimed,
				completed: row.completed,
				failed: row.failed,
				cancelled: row.cancelled,
				waitingClaims: this.#ownerState.waitingClaims,
				waitingResults: this.#ownerState.waitingResults,
			});
		});
	}

	/** Bounded retention maintenance is safe to call concurrently from several hosts. */
	prune(options?: QueuePruneOptions): Promise<QueuePruneResult> {
		return this.#ownerState.perform(
			undefined,
			(signal) =>
				this.#ownerState.transaction(signal, async (transaction) => {
					await this.#ownerState.lockPolicy(transaction, signal);
					return await this.#ownerState.prune(transaction, pruneLimit(options?.limit), signal);
				}),
		);
	}

	/** Stop this view's local waits and join admitted SQL without closing the caller's pool. */
	close(reason?: unknown): Promise<void> {
		if (this.#ownerState.closing !== undefined) return this.#ownerState.closing;
		this.#ownerState.closed.abort(new QueueClosedError(reason));
		this.#ownerState.closing = (async () => {
			await Promise.allSettled([...this.#ownerState.pending]);
			this.#ownerState.emit({ type: 'closed' });
			this.#ownerState.events[Symbol.dispose]();
		})();
		return this.#ownerState.closing;
	}

	/** Async disposal owns only this adapter view. */
	[Symbol.asyncDispose](): Promise<void> {
		return this.close('Queue view was disposed.');
	}
}

export type { QueueOptions } from './options.ts';
export { type Options, PolicyConflictError } from './queue-values.ts';
