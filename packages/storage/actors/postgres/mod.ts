/**
 * Durable actor admission and fenced head commits on a borrowed PostgreSQL pool.
 * Opening the adapter is inert. The application explicitly installs its schema.
 * @module
 */
import * as schema from '@okikio/schema';
import * as sql from '@okikio/sql/postgres';
import type { Database } from '@okikio/sql/postgres';
import * as postgres from '@okikio/sql/postgres/postgresjs';
import type { Pool } from '@okikio/sql/postgres/postgresjs';
import {
	ActorError,
	AddressSchema,
	AlarmSchema,
	json,
	LeaseSchema,
	NameSchema,
	SelectionSchema,
	TicketSchema,
} from '@okikio/workflow/actors/store';
import type { Address, Admission, Claim, JsonValue, Store, Ticket } from '@okikio/workflow/actors/store';
import * as tables from './schema.ts';
import * as statements from './statements.ts';
import * as outbox from '../../outbox/postgres.ts';

export type {
	Address,
	Admission,
	Alarm,
	Claim,
	EffectIntent,
	JsonValue,
	Selection,
	Settlement,
	Status,
	Store,
	Ticket,
	Transition,
} from '@okikio/workflow/actors/store';

/** Borrow an application-owned pool and bound individual database statements. */
export interface Options {
	/** The caller migrates and closes this pool. */
	readonly database: Pool | Database;
	/** Transaction-local timeout in whole milliseconds. @default 5000 */
	readonly statementTimeoutMs?: number;
	/** Outbox namespace and bounds for this database home. The relay uses the same settings. */
	readonly outbox?: Omit<outbox.Options, 'database'>;
}

/** The exact blocked turn observed by an operator. */
export interface Blocked {
	/** Full mailbox identity of the failed turn. */
	readonly ticket: Ticket;
	/** Claim generation that blocked this head. */
	readonly generation: number;
}

/** An authenticated operator's decision about one observed failure. */
export interface Repair extends Blocked {
	/** Retry the same position or advance without a state transition. */
	readonly action: 'retry' | 'skip';
	/** Application-assigned operator identity. */
	readonly operator: string;
	/** Short explanation suitable for the operations audit. */
	readonly reason: string;
}

/** A stored operator decision with database time. */
export interface Decision extends Omit<Repair, 'ticket'> {
	/** Unix epoch milliseconds at which the decision took effect. */
	readonly at: number;
}

/** Actor operations and maintenance on an application-authorized database home. */
export interface ActorStore extends Store {
	/** Inspect the current blocked head before attempting repair. */
	blocked(address: Address): Promise<Blocked | undefined>;
	/** Retry or skip the observed generation atomically with its audit entry. */
	repair(decision: Repair): Promise<boolean>;
	/** Page the audit of one exact turn by increasing generation. */
	history(ticket: Ticket, options?: { readonly after?: number; readonly limit?: number }): Promise<readonly Decision[]>;
	/** Remove finished bodies through a chosen ticket while preserving keys and dispositions. */
	compact(options: { readonly ticket: Ticket; readonly limit?: number }): Promise<number>;
}

const TimeoutSchema = schema.number({ integer: true, minimum: 1, maximum: 60_000 });
const GenerationSchema = schema.number({ integer: true, minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const FingerprintSchema = schema.string({ pattern: /^1:[a-f0-9]{64}$/u });
const MaintenanceLimit = schema.number({ integer: true, minimum: 1, maximum: 100 });
const CursorSchema = schema.number({ integer: true, minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const ActionSchema = schema.union([schema.literal('retry'), schema.literal('skip')]);

/** Install or verify this adapter's schema without rewriting other Utils stores. */
export async function migrate(options: Options): Promise<void> {
	const timeout = TimeoutSchema.parse(options.statementTimeoutMs ?? 5000);
	await postgres.toDatabase(options.database).begin(async (connection) => {
		await sql.one(connection, statements.timeout(timeout));
		await sql.execute(connection, tables.migrationLock);
		if ((await sql.one(connection, tables.installed))?.present) {
			const found = (await sql.one(connection, tables.stored))?.revision;
			if (
				(found !== 1 && found !== 2 && found !== tables.revision) ||
				!(await sql.one(connection, tables.complete))?.present
			) {
				throw new TypeError('The PostgreSQL actor schema revision is unknown or incomplete.');
			}
			if (found === 1) { for (const statement of tables.upgrade) await sql.execute(connection, statement); }
			if (found !== tables.revision) {
				for (const statement of tables.maintenance) await sql.execute(connection, statement);
			} else if (!(await sql.one(connection, tables.auditable))?.present) {
				throw new TypeError('The PostgreSQL actor repair audit is missing.');
			}
			return;
		}
		for (const statement of tables.install) await sql.execute(connection, statement);
	}, { isolation: 'read committed' });
}

/** Read PostgreSQL time after acquiring authority. No host clock decides whether a claim has expired. */
async function now(connection: sql.Executor): Promise<number> {
	return Math.floor((await sql.one(connection, statements.clock))!.now);
}

/** Capture and validate the wire values before waiting on the pool. */
function admission(input: Admission): Admission {
	return {
		address: AddressSchema.parse(input.address),
		version: NameSchema.parse(input.version),
		key: NameSchema.parse(input.key),
		fingerprint: FingerprintSchema.parse(input.fingerprint),
		message: json(input.message),
		initial: json(input.initial),
	};
}

/** A returned row must still authorize this exact head and generation. */
async function guard(connection: sql.Executor, claim: Claim) {
	const { ticket, generation } = claim;
	const row = await sql.one(connection, statements.lock(ticket.address));
	if (
		row === undefined || row.version !== ticket.version || row.generation !== generation ||
		row.head !== ticket.sequence || row.blocked || row.ready === null
	) return undefined;
	const time = await now(connection);
	return row.ready <= time ? undefined : { row, time };
}

/**
 * The locked actor owns both the alarm slot and the next mailbox position. An alarm
 * can use one position beyond the ordinary pending limit. The turn that arms it
 * reserves its retained slot before another admission can consume it.
 */
async function promote(
	connection: sql.Executor,
	address: Address,
	row: {
		readonly head: number;
		readonly next: number;
		readonly ready: number | null;
		readonly alarm_generation: number | null;
		readonly alarm_input: JsonValue;
	},
	time: number,
	incoming?: string,
): Promise<{ next: number; ready: number | null }> {
	const generation = row.alarm_generation;
	if (generation === null || row.next > tables.MaximumRetained) {
		throw new TypeError('A due actor alarm has no generation or reserved admission.');
	}
	const prefix = `alarm:${generation}`;
	let key = prefix;
	// Old or user-chosen keys can use the same text. Preserve them without migrating tickets.
	for (let suffix = 1; key === incoming || await sql.one(connection, statements.keyed(address, key)); suffix++) {
		key = `${prefix}:${suffix}`;
	}
	await sql.execute(
		connection,
		statements.append({
			address,
			key,
			fingerprint: prefix,
			message: row.alarm_input,
		}, row.next),
	);
	const ready = row.head === row.next ? time : row.ready;
	await sql.execute(connection, statements.admit(address, row.next + 1, ready));
	await sql.execute(connection, statements.alarm(address, null, generation));
	return { next: row.next + 1, ready };
}

/**
 * Bind to an existing actor schema. A message, its ordinal, and the ready head are admitted
 * together. A committed reply, replacement state, and head advance also share one transaction.
 * The adapter retains at most 4096 admissions per actor. Ordinary submissions stop at
 * 256 pending turns, with one additional position reserved for a due alarm.
 */
export function open(options: Options): ActorStore {
	const database = postgres.toDatabase(options.database);
	const box = options.outbox === undefined ? undefined : outbox.open({ ...options.outbox, database });
	const timeout = TimeoutSchema.parse(options.statementTimeoutMs ?? 5000);
	const transaction = <Value>(work: (connection: sql.Executor) => Promise<Value>): Promise<Value> =>
		database.begin(async (connection) => {
			await sql.one(connection, statements.timeout(timeout));
			return await work(connection);
		}, { isolation: 'read committed' });

	return {
		alarms: true,
		...(box === undefined ? {} : { effects: true as const }),
		async submit(input) {
			const accepted = admission(input);
			const { address, version, key } = accepted;
			const result = await transaction(async (connection) => {
				// Avoid an insert and its conflict check on the ordinary existing-actor path.
				let row = await sql.one(connection, statements.lock(address));
				if (row === undefined) {
					await sql.execute(connection, statements.create(accepted));
					row = await sql.one(connection, statements.lock(address));
					if (row === undefined) throw new TypeError('Actor creation did not establish a storage row.');
				}
				if (row.version !== version) {
					throw new ActorError('version', 'The stored actor has a different definition version.');
				}
				const prior = await sql.one(connection, statements.keyed(address, key));
				if (prior !== undefined) {
					if (prior.fingerprint !== accepted.fingerprint) {
						throw new ActorError('key_conflict', 'This key already admitted a different message.');
					}
					return { address, version, key, sequence: prior.sequence };
				}
				if (row.blocked) {
					throw new ActorError('blocked', 'Resolve the blocked actor head before admitting new messages.');
				}
				const time = row.alarm_at === null ? undefined : await now(connection);
				const due = row.alarm_at !== null && time !== undefined && row.alarm_at <= time;
				const { next, ready } = due ? await promote(connection, address, row, time, key) : row;
				// The alarm must stay admitted even if this command cannot follow it.
				if (next - row.head >= tables.MaximumPending) return new ActorError('backlog', 'The actor mailbox is full.');
				const pendingAlarm = !due && row.alarm_at !== null;
				const reserved = pendingAlarm ? 1 : 0;
				if (next + reserved > tables.MaximumRetained) {
					return new ActorError('retention', 'The actor has reached its retained admission limit.');
				}
				await sql.execute(connection, statements.append(accepted, next));
				await sql.execute(
					connection,
					statements.admit(address, next + 1, row.head === next ? time ?? await now(connection) : ready),
				);
				return { address, version, key, sequence: next };
			});
			if (result instanceof ActorError) throw result;
			return result;
		},
		async status(input) {
			const ticket = TicketSchema.parse(input);
			if (ticket.sequence > tables.MaximumRetained) return { type: 'missing' };
			const row = await sql.one(database, statements.status(ticket));
			if (row === undefined) return { type: 'missing' };
			if (row.skipped) return { type: 'skipped' };
			if (row.expired) return { type: 'expired' };
			return row.status === 'committed' ? { type: 'committed', reply: row.reply } : { type: row.status };
		},
		async blocked(input) {
			const address = AddressSchema.parse(input);
			return await transaction(async (connection) => {
				const row = await sql.one(connection, statements.lock(address));
				if (!row?.blocked) return undefined;
				const command = await sql.one(connection, statements.head(address, row.head));
				if (command?.status !== 'blocked') throw new TypeError('The actor has no blocked mailbox head.');
				return {
					ticket: { address, version: row.version, key: command.key, sequence: row.head },
					generation: row.generation,
				};
			});
		},
		async repair(input) {
			const ticket = TicketSchema.parse(input.ticket);
			const generation = GenerationSchema.parse(input.generation);
			const action = ActionSchema.parse(input.action);
			const operator = NameSchema.parse(input.operator), reason = NameSchema.parse(input.reason);
			return await transaction(async (connection) => {
				const row = await sql.one(connection, statements.lock(ticket.address));
				if (
					!row?.blocked || row.version !== ticket.version || row.head !== ticket.sequence ||
					row.generation !== generation
				) return false;
				const command = await sql.one(connection, statements.head(ticket.address, ticket.sequence));
				if (command?.key !== ticket.key || command.status !== 'blocked') return false;
				// Bound audit growth even when one head repeatedly lands back in quarantine.
				if (action === 'retry' && (await sql.rows(connection, statements.history(ticket, 0, 16))).length === 16) {
					throw new ActorError('retention', 'The actor head has exhausted its operator retry allowance.');
				}
				if (!await sql.one(connection, statements.repair(ticket, action))) return false;
				const time = await now(connection);
				const head = row.head + (action === 'skip' ? 1 : 0);
				await sql.execute(connection, statements.audit({ ticket, generation, action, operator, reason }, time));
				await sql.execute(
					connection,
					statements.resume(ticket.address, head, head < row.next ? time : null, generation + 1),
				);
				return true;
			});
		},
		async history(input, options = {}) {
			const ticket = TicketSchema.parse(input);
			const after = CursorSchema.parse(options.after ?? 0);
			const limit = MaintenanceLimit.parse(options.limit ?? 100);
			if (ticket.sequence > tables.MaximumRetained) return [];
			return await sql.rows(database, statements.history(ticket, after, limit));
		},
		async compact(options) {
			const ticket = TicketSchema.parse(options.ticket);
			const limit = MaintenanceLimit.parse(options.limit ?? 100);
			if (ticket.sequence > tables.MaximumRetained) return 0;
			return await transaction(async (connection) => {
				const row = await sql.one(connection, statements.lock(ticket.address));
				if (
					!row || row.version !== ticket.version || ticket.sequence >= row.head ||
					!await sql.one(connection, statements.status(ticket))
				) return 0;
				const batch = await sql.rows(connection, statements.compactable(ticket.address, ticket.sequence, limit));
				if (batch.length) {
					await sql.execute(
						connection,
						statements.compact(ticket.address, batch.map((entry) => entry.sequence)),
					);
				}
				return batch.length;
			});
		},
		async take(input, leaseMs) {
			const selection = SelectionSchema.parse(input);
			const duration = LeaseSchema.parse(leaseMs);
			return await transaction(async (connection) => {
				const due = await sql.one(connection, statements.due(selection));
				if (due?.alarm_at != null) {
					const { scope, kind, id } = due;
					const time = await now(connection);
					if (due.alarm_at <= time) await promote(connection, { scope, kind, id }, due, time);
				}
				const row = await sql.one(connection, statements.eligible(selection));
				if (row === undefined) return undefined;
				const address: Address = { scope: row.scope, kind: row.kind, id: row.id };
				const command = await sql.one(connection, statements.head(address, row.head));
				if (command?.status !== 'pending') throw new TypeError('Actor readiness does not identify a pending head.');
				const generation = GenerationSchema.parse(row.generation + 1);
				await sql.execute(connection, statements.lease(address, generation, await now(connection) + duration));
				return {
					ticket: { address, version: row.version, key: command.key, sequence: row.head },
					generation,
					state: row.state,
					message: command.input,
				};
			});
		},
		async finish(input, value) {
			const ticket = TicketSchema.parse(input.ticket);
			const claim = { ...input, ticket, generation: GenerationSchema.parse(input.generation) };
			const state = json(value.state), reply = json(value.reply);
			const alarm = value.alarm == null ? value.alarm : AlarmSchema.parse(value.alarm);
			const effects = value.effects ?? [];
			if (effects.length > 16) throw new RangeError('An actor turn can stage at most 16 effects.');
			if (effects.length && !box) throw new TypeError('Configure an outbox for actor effects.');
			const messages = effects.map(({ id, key, value }) => ({
				id: outbox.NameSchema.parse(id),
				key: outbox.NameSchema.parse(key),
				value: json(value),
			}));
			return await transaction(async (connection) => {
				const authorization = await guard(connection, claim);
				if (authorization === undefined) return false;
				if (alarm && authorization.row.next > tables.MaximumRetained) {
					throw new ActorError('retention', 'The actor has no retained admission for an alarm.');
				}
				const saved = await sql.one(connection, statements.reply(ticket, reply));
				if (saved === undefined) return false;
				if (alarm !== undefined) {
					await sql.execute(connection, statements.alarm(ticket.address, alarm, ticket.sequence));
				}
				// The relay can see these only after the same transaction publishes the actor reply.
				if (box) { for (const message of messages) await box.append(connection, message); }
				// The next turn becomes visible only with the state and receipt that precede it.
				const head = ticket.sequence + 1;
				await sql.execute(
					connection,
					statements.advance(ticket.address, head, head < authorization.row.next ? authorization.time : null, state),
				);
				return true;
			});
		},
		async block(input) {
			const ticket = TicketSchema.parse(input.ticket);
			const claim = { ...input, ticket, generation: GenerationSchema.parse(input.generation) };
			return await transaction(async (connection) => {
				if (await guard(connection, claim) === undefined) return false;
				if (await sql.one(connection, statements.block(ticket)) === undefined) return false;
				await sql.execute(connection, statements.pause(ticket.address));
				return true;
			});
		},
	};
}
