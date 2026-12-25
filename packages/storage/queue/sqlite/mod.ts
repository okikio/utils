/**
 * Keep a work queue in one SQLite database. Use it when the workers share one database file, one Cloudflare D1
 * database, one Durable Object or one browser. Workers that cannot share one need `@okikio/storage/queue/postgres`.
 *
 * The queue borrows a connection. A `node:sqlite` or `bun:sqlite` connection works as it is, and so does any
 * connection made for `@okikio/opfs/driver/sqlite`. SQLite's clock decides when a lease ends. Importing this module
 * opens nothing.
 *
 * @module
 */
import * as context from '@okikio/context';
import type { Context } from '@okikio/context';
import { temporal } from '@okikio/duration/temporal';
import type { Temporal } from '@okikio/duration/temporal';
import { EventBus } from '@okikio/observables/events';
import * as fault from '@okikio/result/fault';
import {
	QueueCapacityError,
	QueueClosedError,
	QueueItemCancelledError,
	QueueItemFailedError,
	QueueItemNotFoundError,
} from '@okikio/scheduler/queue';
import type { Queue, QueueClaim, QueueEventType, QueueReference } from '@okikio/scheduler/queue';
import { cursor, elapsed, inspection, policy as limits, position, pruneLimit } from '@okikio/scheduler/queue/policy';
import * as codec from '@okikio/schema/codec';
import type { Contract, ContractOutput } from '@okikio/schema/codec';
import { observe } from '@okikio/telemetry/observe';
import { count, integer, payload, PolicyConflictError, type QueueOptions, readFailure, text } from '../options.ts';
import { type Database, settle } from './database.ts';
import * as schema from './schema.ts';
import * as statements from './store.ts';
import type { Row } from './store.ts';

export { PolicyConflictError, type QueueOptions } from '../options.ts';
export type { Database, Parameter, Statement } from './database.ts';

/** One queue's payloads, shared limits and borrowed connection. */
export interface Options<Input extends Contract, Output extends Contract> extends QueueOptions<Input, Output> {
	/** The connection to borrow. The application closes it, after it closes the queue. */
	readonly database: Database;
}

/** Ended rows that one ordinary operation may delete. It keeps the write lock short. */
const upkeep = 1000;

/**
 * Create the queue tables. Call it once at startup, before a worker opens the queue. It is safe to call it again, and
 * from more than one process. It refuses an unknown revision and changes nothing.
 */
export async function migrate(options: { readonly database: Database; readonly signal?: AbortSignal }): Promise<void> {
	const { database, signal } = options;
	const run = (sql: string) => settle(signal, () => database.prepare(sql).run());
	for (const sql of schema.version) await run(sql);
	const [stored] = await settle(
		signal,
		() => database.prepare('SELECT revision FROM utils_queue_version WHERE id = 1').all(),
	) as [{ revision: number }];
	if (stored.revision !== schema.revision) throw new Error('Unsupported persistent queue schema revision.');
	for (const sql of schema.install) await run(sql);
}

/** Whether an item has ended. */
function ended({ state }: Pick<Row, 'state'>): boolean {
	return state !== 'queued' && state !== 'claimed';
}

/** Round up to whole milliseconds, so an item is never due before the instant that the caller gave. */
function milliseconds(instant: Temporal.Instant): number {
	const floor = instant.epochMilliseconds;
	return instant.epochNanoseconds > BigInt(floor) * 1_000_000n ? floor + 1 : floor;
}

/**
 * Open a queue on a migrated connection. It runs no SQL until the first operation. That operation checks that every
 * worker uses the same contract and limits.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as schema from '@okikio/schema';
 * import * as queue from '@okikio/storage/queue/sqlite';
 * import { DatabaseSync } from 'node:sqlite';
 *
 * using database = new DatabaseSync('jobs.sqlite');
 * await queue.migrate({ database });
 * await using ctx = context.create({ id: 'mailer' });
 * await using jobs = queue.open({
 * 	database,
 * 	namespace: 'email',
 * 	contract: 'v1',
 * 	input: schema.string(),
 * 	output: schema.string(),
 * });
 * await jobs.add(ctx, 'hello@example.com', { key: 'welcome:42' });
 * ```
 */
export function open<const Input extends Contract, const Output extends Contract>(
	options: Options<Input, Output>,
): Queue<ContractOutput<Input>, ContractOutput<Output>> {
	type In = ContractOutput<Input>;
	type Out = ContractOutput<Output>;

	const { database, namespace, contract } = options;
	codec.input(options.input);
	codec.output(options.input);
	codec.input(options.output);
	codec.output(options.output);
	text(namespace, 'queue namespace', 128);
	text(contract, 'queue contract', 256);
	const { capacity, retention } = limits(options);
	const shared: statements.Policy = { contract, capacity, retained: retention.limit, ttl: retention.milliseconds };
	const poll = count(options.pollMilliseconds ?? 100, 'poll milliseconds', 60_000);
	const maximumBytes = count(options.maximumBytes ?? 1_048_576, 'maximum bytes', 16_777_216);
	const maximumWaiters = count(options.maximumWaiters ?? 1000, 'maximum waiters', 100_000);

	const store = statements.open(database, namespace);
	const events = new EventBus<QueueEventType>();
	const observations = observe(events, { onError: options.onObserverError });
	/** Ends this view's waits. It does not touch saved work. */
	const closed = new AbortController();
	/** Operations that close() must wait for, because they use the borrowed connection. */
	const pending = new Set<Promise<unknown>>();
	const waiting = { claims: 0, results: 0 };
	let agreed = false;
	let closing: Promise<void> | undefined;

	/** Tell local observers about a committed change. A failing observer cannot undo it. */
	const emit = (event: QueueEventType): void => {
		try {
			events.emit(Object.freeze(event));
		} catch { /* The saved state is the truth; an event is only a notice. */ }
	};

	/** Check the shared policy one time, then run `action`. close() waits for every action that started. */
	const perform = <Value>(
		ctx: Context | undefined,
		action: (signal: AbortSignal) => Promise<Value>,
	): Promise<Value> => {
		const work = (async () => {
			if (ctx) context.check(ctx);
			closed.signal.throwIfAborted();
			const signal = ctx ? AbortSignal.any([ctx.signal, closed.signal]) : closed.signal;
			if (!agreed) {
				const saved = await store.policy(signal, shared);
				for (const name of ['contract', 'capacity', 'retained', 'ttl'] as const) {
					if (saved[name] !== shared[name]) throw new PolicyConflictError(namespace);
				}
				agreed = true;
			}
			return await action(signal);
		})();
		pending.add(work);
		return work.finally(() => pending.delete(work));
	};

	/** Run `action` as one of a limited number of local waits. */
	const wait = async <Value>(kind: 'claims' | 'results', action: () => Promise<Value>): Promise<Value> => {
		if (waiting.claims + waiting.results >= maximumWaiters) throw new QueueCapacityError(maximumWaiters);
		waiting[kind]++;
		try {
			return await action();
		} finally {
			waiting[kind]--;
		}
	};

	/** One item. An unknown item is an error. */
	const find = async (signal: AbortSignal, id: string): Promise<Row> => {
		const row = await store.item(signal, id);
		if (!row) throw new QueueItemNotFoundError(id);
		return row;
	};

	/** Decode a claimed row for the application. */
	const claimOf = async (row: Row): Promise<QueueClaim<In>> => {
		// The table's CHECK gives a claimed row all of these fields.
		if (row.claim === null || row.owner === null || row.claimed === null || row.expires === null) {
			throw new TypeError('Invalid saved queue claim.');
		}
		return Object.freeze({
			id: row.claim,
			itemId: row.id,
			owner: row.owner,
			value: await codec.read(options.input, JSON.parse(row.input)),
			attempt: row.attempt,
			claimedAt: temporal.Instant.fromEpochMilliseconds(row.claimed),
			expiresAt: temporal.Instant.fromEpochMilliseconds(row.expires),
		});
	};

	/**
	 * Decode new claims. The claims are saved already, because SQLite must not wait for an application's decoder. When one
	 * fails, or the caller cancels, give every claim back. Otherwise the items stay blocked until their leases end.
	 */
	const deliver = async (rows: readonly Row[], signal: AbortSignal): Promise<readonly QueueClaim<In>[]> => {
		try {
			const claims: QueueClaim<In>[] = [];
			for (const row of rows) claims.push(await claimOf(row));
			signal.throwIfAborted();
			return Object.freeze(claims);
		} catch (error) {
			// The signal can be aborted here, so the return does not use it. A lost process leaves the lease to end.
			for (const row of rows) await store.unclaim({ id: row.claim!, itemId: row.id, owner: row.owner! });
			throw error;
		}
	};

	/** The queue's identity inside an inspection cursor. */
	const identity = JSON.stringify(['sqlite', namespace, contract]);

	/** Stop local waits and join active operations. Saved work and the connection stay. */
	const close = (reason?: unknown): Promise<void> => {
		if (closing) return closing;
		closed.abort(new QueueClosedError(reason));
		closing = (async () => {
			await Promise.allSettled(pending);
			emit({ type: 'closed' });
			events[Symbol.dispose]();
		})();
		return closing;
	};

	return Object.freeze<Queue<In, Out>>({
		events: observations,

		add: (ctx, input, given = {}) =>
			perform(ctx, async (signal) => {
				const { key, availableAt } = given;
				if (key !== undefined) text(key, 'queue key', 512);
				const priority = integer(given.priority ?? 0, 'queue priority');
				const encoded = payload(await codec.write(options.input, input), maximumBytes).text;
				const id = crypto.randomUUID();
				await store.prune(signal, shared, upkeep);
				const item = {
					id,
					key: key ?? null,
					input: encoded,
					priority,
					available: availableAt === undefined ? null : milliseconds(availableAt),
				};
				while (!await store.add(signal, item, capacity)) {
					const reason = await store.admission(signal, item.key);
					if (reason.id !== null) return Object.freeze({ id: reason.id });
					if (reason.occupied >= capacity) throw new QueueCapacityError(capacity);
					// The key or the full queue is gone since the first statement, so try again.
				}
				emit({ type: 'added', itemId: id, ...(key === undefined ? {} : { key }) });
				return Object.freeze({ id });
			}),

		redrive: (ctx, ref, given) =>
			perform(ctx, async (signal) => {
				text(given.key, 'redrive key', 512);
				const id = crypto.randomUUID();
				while (!await store.redrive(signal, { id, key: given.key, from: ref.id }, capacity)) {
					const source = await find(signal, ref.id);
					if (source.state !== 'failed' && source.state !== 'cancelled') {
						throw new TypeError('Redrive requires a retained failed or cancelled item.');
					}
					const reason = await store.admission(signal, given.key);
					if (reason.id !== null) {
						if (reason.origin !== ref.id) throw new TypeError('Redrive key belongs to another logical item.');
						return Object.freeze({ id: reason.id });
					}
					if (reason.occupied >= capacity) throw new QueueCapacityError(capacity);
				}
				emit({ type: 'added', itemId: id, key: given.key });
				return Object.freeze({ id });
			}),

		inspect: async (given) => {
			inspection(given);
			const start = given.cursor === undefined ? undefined : position(given.cursor, identity, given.state);
			return await perform(undefined, async (signal) => {
				const through = start ? Number(start[1]) : await store.last(signal);
				let after = start ? Number(start[0]) : 0;
				const rows = await store.page(signal, after, through, given.maximumScanned);
				const entries = [];
				let scanned = 0;
				for (const row of rows) {
					if (entries.length === given.limit) break;
					after = row.sequence;
					scanned++;
					if (given.state !== undefined && row.state !== given.state) continue;
					entries.push(Object.freeze({
						id: row.id,
						state: row.state,
						priority: row.priority,
						attempt: row.attempt,
						...(row.redriven_from === null ? {} : { redrivenFrom: row.redriven_from }),
					}));
				}
				// The page has every row up to `through`, so there is nothing after it.
				if (scanned === rows.length && rows.length < given.maximumScanned) after = through;
				return Object.freeze({
					entries: Object.freeze(entries),
					scanned,
					...(after < through ? { cursor: cursor(identity, given.state, String(after), String(through)) } : {}),
				});
			});
		},

		claim: (ctx, given = {}) =>
			perform(ctx, async (signal) => {
				const owner = given.owner ?? ctx.id;
				text(owner, 'claim owner', 512);
				const limit = count(given.limit ?? 1, 'claim limit', 1000);
				if (given.ref && limit !== 1) throw new TypeError('A specific queue ref claim limit must be 1.');
				const lease = elapsed(given.duration ?? { seconds: 30 }, 'claim duration');
				const attempt = async (): Promise<readonly QueueClaim<In>[]> => {
					const rows = await store.claim(signal, { limit, owner, lease, ref: given.ref?.id ?? null });
					const claims = await deliver(rows, signal);
					for (const claim of claims) {
						emit({
							type: 'claimed',
							itemId: claim.itemId,
							claimId: claim.id,
							owner: claim.owner,
							attempt: claim.attempt,
						});
					}
					return claims;
				};
				/** An unknown item is an error; an ended item can never be claimed, so a wait would not end. */
				const { ref } = given;
				const over = ref && (async () => ended(await find(signal, ref.id)));
				if (!given.wait) {
					const claims = await attempt();
					if (!claims.length) await over?.();
					return claims;
				}
				return await wait('claims', async () => {
					while (true) {
						const claims = await attempt();
						if (claims.length || await over?.()) return claims;
						await ctx.clock.sleep(poll, signal);
					}
				});
			}),

		wait: (ctx, ref) =>
			perform(ctx, (signal) =>
				wait('claims', async () => {
					while (true) {
						const status = await store.status(signal, ref.id);
						if (!status) throw new QueueItemNotFoundError(ref.id);
						if (ended(status)) return 'terminal';
						if (status.claimable) return 'claimable';
						await ctx.clock.sleep(poll, signal);
					}
				})),

		complete: (ctx, claim, output) =>
			perform(ctx, async (signal) => {
				const encoded = payload(await codec.write(options.output, output), maximumBytes).text;
				await store.finish(signal, claim, { state: 'completed', output: encoded });
				emit({ type: 'completed', itemId: claim.itemId, claimId: claim.id });
			}),

		fail: (ctx, claim, failure) =>
			perform(ctx, async (signal) => {
				text(failure.id, 'failure id', 512);
				if (typeof failure.message !== 'string') throw new TypeError('Failure message must be text.');
				const encoded = payload(failure, maximumBytes).text;
				await store.finish(signal, claim, { state: 'failed', failure: encoded });
				emit({ type: 'failed', itemId: claim.itemId, claimId: claim.id, failureId: failure.id });
			}),

		retry: (ctx, claim, given = {}) =>
			perform(ctx, async (signal) => {
				if (given.availableAt !== undefined && given.delay !== undefined) {
					throw new TypeError('Retry accepts availableAt or delay, not both.');
				}
				const delay = elapsed(given.delay ?? { milliseconds: 0 }, 'retry delay', true);
				const { available } = await store.retry(signal, claim, {
					delay,
					available: given.availableAt === undefined ? null : milliseconds(given.availableAt),
					priority: given.priority === undefined ? null : integer(given.priority, 'queue priority'),
				});
				emit({
					type: 'retried',
					itemId: claim.itemId,
					claimId: claim.id,
					availableAt: temporal.Instant.fromEpochMilliseconds(available).toString(),
				});
			}),

		cancel: (ctx, owner, reason) =>
			perform(ctx, async (signal) => {
				const message = reason === undefined ? null : fault.message(reason).slice(0, 2048);
				const claim = 'itemId' in owner ? owner : undefined;
				const id = claim?.itemId ?? owner.id;
				const changed = await store.cancel(signal, id, message, claim);
				// An item that ended already stays as it is. An unknown item is an error.
				if (!changed) await find(signal, id);
				if (changed) emit({ type: 'cancelled', itemId: id });
			}),

		result: (ctx, ref: QueueReference) =>
			perform(ctx, (signal) =>
				wait('results', async () => {
					while (true) {
						const row = await find(signal, ref.id);
						if (row.state === 'completed') return await codec.read(options.output, JSON.parse(row.output!));
						if (row.state === 'failed') throw new QueueItemFailedError(ref.id, readFailure(JSON.parse(row.failure!)));
						if (row.state === 'cancelled') throw new QueueItemCancelledError(ref.id, row.cancellation);
						await ctx.clock.sleep(poll, signal);
					}
				})),

		renew: (ctx, claim, duration) =>
			perform(ctx, async (signal) => {
				const lease = elapsed(duration, 'renewal duration');
				const { expires } = await store.renew(signal, claim, lease);
				const expiresAt = temporal.Instant.fromEpochMilliseconds(expires!);
				emit({ type: 'renewed', itemId: claim.itemId, claimId: claim.id, expiresAt: expiresAt.toString() });
				// The input never changes, so the caller's decoded value is still right.
				return Object.freeze({ ...claim, expiresAt });
			}),

		stats: () =>
			perform(undefined, async (signal) => {
				const { queued, claimed, completed, failed, cancelled } = await store.stats(signal);
				return Object.freeze({
					queued,
					claimed,
					completed,
					failed,
					cancelled,
					waitingClaims: waiting.claims,
					waitingResults: waiting.results,
				});
			}),

		prune: (given) => perform(undefined, async (signal) => await store.prune(signal, shared, pruneLimit(given?.limit))),

		close,
		[Symbol.asyncDispose]: () => close('Queue view was disposed.'),
	});
}
