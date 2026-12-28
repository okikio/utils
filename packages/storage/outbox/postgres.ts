/**
 * Transactional acceptance and fenced, at-least-once delivery over a borrowed database. Imports issue no SQL.
 *
 * The application owns the client. Pass a Postgres.js pool or transaction, or any `@okikio/sql` executor (and
 * database, for the operations that own a transaction): that is how an application using Drizzle, Kysely or another
 * client joins its own transaction. Every table is defined in `schema.ts` and every statement is built in
 * `statements.ts`, without SQL strings.
 *
 * @module
 */
import * as schema from '@okikio/schema';
import * as json from '@okikio/collection/record/json';
import * as sql from '@okikio/sql/postgres';
import type { Database, Executor } from '@okikio/sql/postgres';
import * as postgres from '@okikio/sql/postgres/postgresjs';
import type { Client, Pool } from '@okikio/sql/postgres/postgresjs';
import * as retire from './retire.ts';
import * as statements from './statements.ts';
import * as tables from './schema.ts';
import { OutboxError } from './errors.ts';

export { OutboxError } from './errors.ts';
export { type PolicyType, resize } from './policy.ts';

export type { CompletedOptions, RetiredType } from './retire.ts';
export type { Database, Executor } from '@okikio/sql/postgres';
export type { Client, Pool } from '@okikio/sql/postgres/postgresjs';
/** The messages table, for building a `completed()` condition. */
export { messages } from './schema.ts';

/** Bound namespace, definition and occurrence keys before a database transaction acquires locks. */
export const NameSchema: schema.JsonReader<string, string> = schema.string({ minLength: 1, maxLength: 512 });
/** A logical message key is unique within its namespace and definition ID. Payloads must be finite JSON. */
export interface MessageType {
	/** Exact message/effect definition ID used to select a trusted decoder. */
	readonly id: string;
	/** Stable occurrence key within that definition and namespace; retries reuse it. */
	readonly key: string;
	/** Finite JSON payload, including JSON null. Live objects and SQL NULL are not payload values. */
	readonly value: unknown;
}
/** A detached receipt; the token grants no authorization and only fences one dispatch attempt. */
export interface ClaimType extends MessageType {
	/** Fresh reservation fence; an expired or replaced token cannot acknowledge delivery. */
	readonly token: string;
	/** One-based delivery attempt, including claims whose sink never replied. */
	readonly attempt: number;
	/** Namespace prevents an otherwise matching claim from crossing application partitions. */
	readonly namespace: string;
}
/** Retained delivery state. Completion means the sink accepted, not that arbitrary external effects were exactly once. */
export const StateSchema: schema.JsonReader<
	'complete' | 'pending' | 'leased' | 'failed',
	'complete' | 'pending' | 'leased' | 'failed'
> = schema.oneOf(['pending', 'leased', 'complete', 'failed']);
/** Validated retained state, read without extending the current delivery lease. */
export type StateType = schema.Output<typeof StateSchema>;
/** Metadata omits payloads and claim tokens so operator lists do not expose message contents or settlement fences. */
export const EntrySchema: schema.ObjectReader<{
	readonly id: typeof NameSchema;
	readonly key: typeof NameSchema;
	readonly state: typeof StateSchema;
	readonly attempt: schema.JsonReader<number, number>;
	readonly budget: schema.JsonReader<number, number>;
	readonly due: schema.JsonReader<number, number>;
	readonly updated: schema.JsonReader<number, number>;
	readonly expires: schema.JsonReader<number | null, number | null>;
	readonly failure: schema.JsonReader<string | null, string | null>;
}, 'reject'> = schema.object({
	/** Trusted definition identity, paired with key for pagination and recovery. */
	id: NameSchema,
	/** Stable occurrence identity; redelivery keeps this key so sink receipts remain effective. */
	key: NameSchema,
	/** Stored state, which changes only through explicit adapter operations. */
	state: StateSchema,
	/** Lifetime claims, including attempts lost to process crashes. Never reset by redrive. */
	attempt: schema.number({ integer: true, minimum: 0 }),
	/** Lifetime claims at the start of the current bounded delivery budget. */
	budget: schema.number({ integer: true, minimum: 0 }),
	/** Earliest next delivery time in database epoch milliseconds. */
	due: schema.number(),
	/** Most recent state change in database epoch milliseconds. */
	updated: schema.number(),
	/** Lease deadline in database epoch milliseconds, or null outside an active reservation. */
	expires: schema.nullable(schema.number()),
	/** Caller-supplied safe diagnostic code or summary, never an automatically serialized exception. */
	failure: schema.nullable(NameSchema),
});
/** Detached operator metadata validated at the SQL boundary. */
export type EntryType = schema.Output<typeof EntrySchema>;
/** One committed recovery decision. Pruning its message removes the associated audit records. */
export const RepairSchema: schema.ObjectReader<{
	readonly attempt: schema.JsonReader<number, number>;
	readonly actor: typeof NameSchema;
	readonly reason: typeof NameSchema;
	readonly updated: schema.JsonReader<number, number>;
}, 'reject'> = schema.object({
	/** Lifetime attempt observed before another bounded budget was granted. */
	attempt: schema.number({ integer: true, minimum: 1 }),
	/** Application-authenticated operator identity; the adapter does not establish identity. */
	actor: NameSchema,
	/** Safe explanation of the reconciliation or correction that permits redelivery. */
	reason: NameSchema,
	/** Database epoch milliseconds when recovery committed. */
	updated: schema.number(),
});
/** Detached safe recovery metadata. */
export type RepairType = schema.Output<typeof RepairSchema>;
/** An explicit operator decision about one observed failed occurrence. */
export interface RedriveOptions {
	/** Exact retained message definition ID. */
	readonly id: string;
	/** Exact retained occurrence key; sink deduplication continues to use it. */
	readonly key: string;
	/** Observed lifetime attempt. A newer failure makes this decision stale. */
	readonly attempt: number;
	/** Operator identity established by the caller's authorization layer. */
	readonly actor: string;
	/** Safe explanation, at most 512 code points; never credentials or raw exceptions. */
	readonly reason: string;
}
/** Position in byte-ordered message identity. This is a live traversal, not a database snapshot. */
export interface PositionType {
	/** Definition identity of the last returned row. */
	readonly id: string;
	/** Occurrence identity of the last returned row. */
	readonly key: string;
}
/** One bounded operator page; a next position means more rows existed when this query ran. */
export interface PageType {
	/** At most the requested limit; no payloads or claim tokens. */
	readonly entries: readonly EntryType[];
	/** Pass unchanged with the same state filter to continue after the last returned identity. */
	readonly next?: PositionType;
}
/** Explicit retry policy and safe diagnostics. Never pass secrets or unredacted provider errors as reason. */
export interface RetryOptions {
	/** Database-clock delay, from zero to one day in milliseconds. @default 1000 */
	readonly delayMs?: number;
	/** Retained safe diagnostic, at most 512 Unicode code points. Omission clears the previous diagnostic. */
	readonly reason?: string;
}
/** Bounded shared admission policy; every view of a namespace must agree. */
export interface Options {
	/**
	 * Application-owned pool, borrowed for short transactions and never closed by the outbox: a Postgres.js pool, or a
	 * {@link Database} that runs statements and opens transactions on another client.
	 */
	readonly database: Pool | Database;
	/** Application partition, not an authorization boundary; all views must share the same policy. */
	readonly namespace: string;
	/** Includes retained terminal messages. Prune explicitly to release capacity. @default 10000 */
	readonly maximum?: number;
	/** Canonical JSON payload limit, at most 16 MiB. @default 1048576 */
	readonly maximumBytes?: number;
	/** Exhausted expired/retried claims become failed and are never silently redriven. @default 8 */
	readonly maximumAttempts?: number;
}
/** Install only this adapter's revision. Applications own running migrations and transaction pools. */
export async function migrate({ database }: { readonly database: Pool | Database }): Promise<void> {
	await postgres.toDatabase(database).begin(async (transaction) => {
		await sql.execute(transaction, tables.migrationLock);
		for (const statement of tables.prepare) await sql.execute(transaction, statement);
		const stored = (await sql.one(transaction, tables.stored))?.revision;
		if (stored === undefined || !tables.supported.includes(stored)) {
			throw new TypeError('Unsupported outbox schema revision.');
		}
		for (const statement of tables.install) await sql.execute(transaction, statement);
	});
}
/** Reject unbounded durations/counts before obtaining database ownership. @internal */
function count(value: number, maximum: number): number {
	if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new RangeError('Outbox bound is invalid.');
	return value;
}
/** Database time is read after serialization, so an expired claim cannot acknowledge a late sink result. @internal */
async function now(transaction: Executor): Promise<number> {
	return (await sql.one(transaction, statements.now))!.now;
}
/**
 * Prepare an outbox for one namespace. To send an invoice notification after
 * saving the invoice, call append() inside the same transaction as the save.
 * The application commits both writes together. A delivery worker later claims
 * and sends the saved message using its own short transactions.
 *
 * If the database connection drops during commit, retry with the same message
 * key and payload. Retained messages let the outbox recognize the retry.
 * Pruning a message allows that key to be accepted again.
 */
export function open(
	options: Options,
): Readonly<
	{
		/** Join the caller's transaction. Reusing a retained key requires the same payload. */
		append(transaction: Client | Executor, message: MessageType): Promise<void>;
		/** Reserve a bounded batch with fresh lease tokens; expired work can be delivered again. */
		claim(options?: { readonly limit?: number; readonly leaseMs?: number }): Promise<readonly ClaimType[]>;
		/** Record sink acceptance only while this exact claim remains current and unexpired. */
		complete(claim: ClaimType): Promise<void>;
		/** Release a claim for later delivery. External sink work may already have happened. */
		retry(claim: ClaimType, delay?: number | RetryOptions): Promise<void>;
		/** Extend only a current unexpired reservation. Renewal does not prove the sink stopped after lease loss. */
		renew(claim: ClaimType, leaseMs?: number): Promise<void>;
		/** Read retained delivery state without renewing its lease. */
		inspect(id: string, key: string): Promise<StateType | undefined>;
		/** Inspect a bounded live page in byte-ordered identity order. No payloads or tokens are returned. */
		list(
			options?: { readonly state?: StateType; readonly limit?: number; readonly after?: PositionType },
		): Promise<PageType>;
		/** Grant failed work another finite budget after sink reconciliation. Concurrent/stale decisions reject. */
		redrive(options: RedriveOptions): Promise<void>;
		/** Read at most 1000 recovery decisions in ascending attempt order; continue after the last attempt. */
		history(
			id: string,
			key: string,
			options?: { readonly after?: number; readonly limit?: number },
		): Promise<readonly RepairType[]>;
		/** Remove a bounded terminal batch; removal ends deduplication for those message keys. */
		prune(before: number, limit?: number): Promise<number>;
		/** List completed messages, oldest first, without locks; failed ones are never listed. See `retire.ts`. */
		completed(options: retire.CompletedOptions): Promise<readonly retire.RetiredType[]>;
		/** Delete one completed message inside the caller's transaction; `false` when it no longer qualifies. */
		remove(
			transaction: Client | Executor,
			message: { readonly id: string; readonly key: string },
			before: number,
		): Promise<boolean>;
	}
> {
	const namespace = NameSchema.parse(options.namespace);
	const maximum = count(options.maximum ?? 10000, 1000000);
	const bytes = count(options.maximumBytes ?? 1048576, 16777216);
	const attempts = count(options.maximumAttempts ?? 8, 10000);
	const database = postgres.toDatabase(options.database);
	/** Serialize capacity and policy with insertion. A duplicate message does not consume another slot. */
	async function policy(transaction: Executor): Promise<void> {
		await sql.execute(transaction, statements.guard(namespace));
		await sql.execute(transaction, statements.addPolicy(namespace, { maximum, bytes, attempts }));
		const row = (await sql.one(transaction, statements.policy(namespace)))!;
		if (row.maximum !== maximum || row.bytes !== bytes || row.attempts !== attempts) throw new OutboxError('policy');
	}
	/** Check a claim's identity before any statement runs. */
	function identify(claim: ClaimType): statements.MessageKeyType {
		if (claim.namespace !== namespace) throw new OutboxError('stale');
		for (const value of [claim.id, claim.key, claim.token]) NameSchema.parse(value);
		return { namespace, id: claim.id, key: claim.key };
	}
	/** A current unexpired token alone can mutate delivery. Repeated successful acknowledgement is idempotent. */
	async function settle(
		claim: ClaimType,
		complete: boolean,
		delay: number,
		failure: string | null = null,
	): Promise<void> {
		const message = identify(claim);
		await database.begin(async (transaction) => {
			const row = await sql.one(transaction, statements.lease(message));
			const time = await now(transaction);
			if (complete && row?.state === 'complete' && row.token === claim.token) return;
			if (!row || row.state !== 'leased' || row.token !== claim.token || (row.expires ?? 0) <= time) {
				throw new OutboxError('stale');
			}
			let state: 'complete' | 'failed' | 'pending' = 'complete';
			if (!complete) state = row.attempt - row.budget >= attempts ? 'failed' : 'pending';
			await sql.execute(transaction, statements.settle({ ...message, state, due: time + delay, time, failure }));
		});
	}
	return Object.freeze({
		/** Accept inside the same transaction as the business write. Changed payload under a retained key rejects. */
		async append(client: Client | Executor, message: MessageType): Promise<void> {
			NameSchema.parse(message.id);
			NameSchema.parse(message.key);
			const transaction = postgres.toExecutor(client);
			const text = json.stringify(message.value, { maximumBytes: bytes, maximumDepth: 64 });
			await policy(transaction);
			const key = { namespace, id: message.id, key: message.key };
			const old = await sql.one(transaction, statements.payload(key));
			if (old) {
				if (json.stringify(old.value, { maximumBytes: bytes }) !== text) throw new OutboxError('conflict');
				return;
			}
			if ((await sql.one(transaction, statements.size(namespace)))!.count >= maximum) throw new OutboxError('capacity');
			// The checked canonical text is what gets stored, so a repeated append compares exactly.
			await sql.execute(
				transaction,
				statements.insert({ ...key, value: JSON.parse(text), time: await now(transaction) }),
			);
		},
		/** Atomically reserve at most 100 messages; expired claims can be redelivered with a fresh token. No background polling. */
		async claim(
			{ limit = 1, leaseMs = 30000 }: { readonly limit?: number; readonly leaseMs?: number } = {},
		): Promise<readonly ClaimType[]> {
			count(limit, 100);
			count(leaseMs, 86400000);
			return await database.begin(async (transaction) => {
				await policy(transaction);
				const time = await now(transaction);
				await sql.execute(transaction, statements.exhaust(namespace, time, attempts));
				const rows = await sql.rows(transaction, statements.candidates(namespace, { time, attempts, limit }));
				const claims: ClaimType[] = [];
				for (const row of rows) {
					const token = crypto.randomUUID(), attempt = row.attempt + 1;
					await sql.execute(
						transaction,
						statements.reserve({ namespace, id: row.id, key: row.key, token, attempt, expires: time + leaseMs, time }),
					);
					claims.push(Object.freeze({ namespace, id: row.id, key: row.key, value: row.value, token, attempt }));
				}
				return Object.freeze(claims);
			});
		},
		/** Call only after idempotent sink acceptance. A late/foreign claim rejects without changing state. */
		complete(claim: ClaimType): Promise<void> {
			return settle(claim, true, 0);
		},
		/** Retry with a bounded explicit delay; exhausted attempts become failed. Sink effects may already have happened. */
		retry(claim: ClaimType, delay: number | RetryOptions = 1000): Promise<void> {
			const delayMs = typeof delay === 'number' ? delay : delay.delayMs ?? 1000;
			const reason = typeof delay === 'number' ? null : delay.reason ?? null;
			if (!Number.isSafeInteger(delayMs) || delayMs < 0 || delayMs > 86400000) {
				throw new RangeError('Invalid outbox retry delay.');
			}
			if (reason !== null) NameSchema.parse(reason);
			return settle(claim, false, delayMs, reason);
		},
		/** Serialize renewal with settlement and replacement. A lost lease cannot be revived. */
		async renew(claim: ClaimType, leaseMs = 30000): Promise<void> {
			count(leaseMs, 86400000);
			const message = identify(claim);
			await database.begin(async (transaction) => {
				const row = await sql.one(transaction, statements.lease(message));
				const time = await now(transaction);
				if (row?.state !== 'leased' || row.token !== claim.token || (row.expires ?? 0) <= time) {
					throw new OutboxError('stale');
				}
				await sql.execute(transaction, statements.extend({ ...message, expires: time + leaseMs, time }));
			});
		},
		/** Read retained delivery state without extending any lease. */
		async inspect(id: string, key: string): Promise<StateType | undefined> {
			NameSchema.parse(id);
			NameSchema.parse(key);
			return (await sql.one(database, statements.inspect({ namespace, id, key })))?.state;
		},
		/** Keep identity order independent of the database's locale. State changes may enter or leave later pages. */
		async list(
			{ state, limit = 100, after }: {
				readonly state?: StateType;
				readonly limit?: number;
				readonly after?: PositionType;
			} = {},
		): Promise<PageType> {
			count(limit, 1000);
			if (state !== undefined) StateSchema.parse(state);
			if (after) {
				NameSchema.parse(after.id);
				NameSchema.parse(after.key);
			}
			const rows = await sql.rows(
				database,
				statements.page(namespace, { ...(state ? { state } : {}), ...(after ? { after } : {}), limit }),
			);
			const entries = Object.freeze(rows.slice(0, limit).map((row) => Object.freeze(EntrySchema.parse(row))));
			const last = entries.at(-1);
			const hasNext = rows.length > limit && last;
			return Object.freeze({
				entries,
				...(hasNext ? { next: Object.freeze({ id: last.id, key: last.key }) } : {}),
			});
		},
		/** Recovery is an operator decision, not an automatic retry. Payload and occurrence identity remain unchanged. */
		async redrive(
			{ id, key, attempt, actor, reason }: RedriveOptions,
		): Promise<void> {
			for (const value of [id, key, actor, reason]) NameSchema.parse(value);
			count(attempt, 2147473647);
			const message = { namespace, id, key };
			await database.begin(async (transaction) => {
				await policy(transaction);
				const row = await sql.one(transaction, statements.lease(message));
				if (row?.state !== 'failed' || row.attempt !== attempt) throw new OutboxError('stale');
				const time = await now(transaction);
				// Audit and renewed admission commit together. Clearing the token fences
				// all previous acknowledgements even before the next claim is reserved.
				await sql.execute(transaction, statements.addRepair({ ...message, attempt, actor, reason, time }));
				await sql.execute(transaction, statements.redrive({ ...message, time }));
			});
		},
		/** Retained audit reads neither extend a reservation nor authorize another delivery. */
		async history(
			id: string,
			key: string,
			{ after = 0, limit = 100 }: { readonly after?: number; readonly limit?: number } = {},
		): Promise<readonly RepairType[]> {
			NameSchema.parse(id);
			NameSchema.parse(key);
			count(limit, 1000);
			if (!Number.isSafeInteger(after) || after < 0) throw new RangeError('Invalid repair history position.');
			const rows = await sql.rows(database, statements.history({ namespace, id, key, after, limit }));
			return Object.freeze(rows.map((row) => Object.freeze(RepairSchema.parse(row))));
		},
		/** Remove a bounded terminal batch. Callers must preserve their required deduplication window. */
		async prune(before: number, limit = 100): Promise<number> {
			if (!Number.isSafeInteger(before) || before < 0) throw new RangeError('Invalid retention cutoff.');
			count(limit, 1000);
			return (await sql.rows(database, statements.prune(namespace, { before, limit }))).length;
		},
		/** Candidates only: the caller locks and rechecks its own records before calling remove(). */
		completed(query: retire.CompletedOptions): Promise<readonly retire.RetiredType[]> {
			return retire.completed(
				query.database === undefined ? database : postgres.toExecutor(query.database),
				namespace,
				query,
			);
		},
		/** Joins the caller's transaction and rechecks state and time before deleting. */
		remove(
			transaction: Client | Executor,
			message: { readonly id: string; readonly key: string },
			before: number,
		): Promise<boolean> {
			NameSchema.parse(message.id);
			NameSchema.parse(message.key);
			return retire.remove(postgres.toExecutor(transaction), namespace, message, before);
		},
	});
}
/** Inert adapter contract. Every live connection remains owned by the application. */
export type Outbox = ReturnType<typeof open>;
