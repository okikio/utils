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
import type { Address, Admission, Claim, JsonValue } from '@okikio/workflow/actors/store';
import * as tables from './schema.ts';
import * as statements from './statements.ts';
import * as routes from './routes.ts';
import * as outbox from '../../outbox/postgres.ts';

import { maximumSequence } from '../limits.ts';
import type { ActorStore } from '../types.ts';

export { changeRoute, StaleRouteError } from './routes.ts';
export type { Route } from './routes.ts';
export type { ActorStore, Blocked, Decision, Repair } from '../types.ts';
export type {
	Address,
	Admission,
	Alarm,
	Claim,
	EffectIntent,
	JsonValue,
	Schedule,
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
	/** Borrow authority for one routed scope. A changed revision invalidates this store. */
	readonly route?: routes.Route;
	/** Transaction-local timeout in whole milliseconds. @default 5000 */
	readonly statementTimeoutMs?: number;
	/** Outbox namespace and bounds for this database home. The relay uses the same settings. */
	readonly outbox?: Omit<outbox.Options, 'database'>;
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
	await postgres.toDatabase(options.database).begin(async (tx) => {
		await sql.one(tx, statements.timeout(timeout));
		await sql.execute(tx, tables.migrationLock);
		if ((await sql.one(tx, tables.installed))?.present) {
			const found = (await sql.one(tx, tables.stored))?.revision;
			if (
				(found !== 1 && found !== 2 && found !== 3 && found !== tables.revision) ||
				!(await sql.one(tx, tables.complete))?.present
			) {
				throw new TypeError('The PostgreSQL actor schema revision is unknown or incomplete.');
			}
			if (found === 1) { for (const statement of tables.upgrade) await sql.execute(tx, statement); }
			if (found === 1 || found === 2) {
				for (const statement of tables.maintenance) await sql.execute(tx, statement);
			}
			if (!(await sql.one(tx, tables.auditable))?.present) {
				throw new TypeError('The PostgreSQL actor repair audit is missing.');
			}
			if (found !== tables.revision) await tables.widen(tx);
		} else {
			for (const statement of tables.install) await sql.execute(tx, statement);
		}
		if (!(await sql.one(tx, routes.installed))?.present) await sql.execute(tx, routes.install);
	}, { isolation: 'read committed' });
}

/** Read PostgreSQL time after acquiring authority. No host clock decides whether a claim has expired. */
async function now(tx: sql.Executor): Promise<number> {
	return Math.floor((await sql.one(tx, statements.clock))!.now);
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
async function guard(tx: sql.Executor, claim: Claim) {
	const { ticket, generation } = claim;
	const row = await sql.one(tx, statements.lock(ticket.address));
	if (
		row === undefined || row.version !== ticket.version || row.generation !== generation ||
		row.head !== ticket.sequence || row.blocked || row.ready === null
	) return undefined;
	const time = await now(tx);
	return row.ready <= time ? undefined : { row, time };
}

/**
 * The locked actor owns both the alarm slot and the next mailbox position. An alarm
 * can use one position beyond the ordinary pending limit. The turn that arms it
 * reserves its retained slot before another admission can consume it.
 */
async function promote(
	tx: sql.Executor,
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
	if (generation === null || row.next > maximumSequence) {
		throw new TypeError('A due actor alarm has no generation or reserved admission.');
	}
	const prefix = `alarm:${generation}`;
	let key = prefix;
	// Old or user-chosen keys can use the same text. Preserve them without migrating tickets.
	for (let suffix = 1; key === incoming || await sql.one(tx, statements.keyed(address, key)); suffix++) {
		key = `${prefix}:${suffix}`;
	}
	await sql.execute(
		tx,
		statements.append({
			address,
			key,
			fingerprint: prefix,
			message: row.alarm_input,
		}, row.next),
	);
	const ready = row.head === row.next ? time : row.ready;
	await sql.execute(tx, statements.admit(address, row.next + 1, ready));
	await sql.execute(tx, statements.alarm(address, null, generation));
	return { next: row.next + 1, ready };
}

/**
 * Bind to an existing actor schema. A message, its ordinal, and the ready head are admitted
 * together. A committed reply, replacement state, and head advance also share one transaction.
 * The adapter keeps command keys after receipt compaction. Ordinary submissions stop at
 * 256 pending turns, with one additional position reserved for a due scheduled command.
 */
export function open(options: Options): ActorStore {
	const database = postgres.toDatabase(options.database);
	const box = options.outbox === undefined ? undefined : outbox.open({ ...options.outbox, database });
	const timeout = TimeoutSchema.parse(options.statementTimeoutMs ?? 5000);
	const route = options.route && routes.validate(options.route);
	const transaction = <Value>(scope: string, work: (tx: sql.Executor) => Promise<Value>): Promise<Value> =>
		database.begin(async (tx) => {
			await sql.one(tx, statements.timeout(timeout));
			await routes.guard(tx, scope, route);
			return await work(tx);
		}, { isolation: 'read committed' });

	return {
		alarms: true,
		...(box === undefined ? {} : { effects: true as const }),
		async submit(input) {
			const accepted = admission(input);
			const { address, version, key } = accepted;
			const result = await transaction(address.scope, async (tx) => {
				// Avoid an insert and its conflict check on the ordinary existing-actor path.
				let row = await sql.one(tx, statements.lock(address));
				if (row === undefined) {
					await sql.execute(tx, statements.create(accepted));
					row = await sql.one(tx, statements.lock(address));
					if (row === undefined) throw new TypeError('Actor creation did not establish a storage row.');
				}
				if (row.version !== version) {
					throw new ActorError('version', 'The stored actor has a different definition version.');
				}
				const prior = await sql.one(tx, statements.keyed(address, key));
				if (prior !== undefined) {
					if (prior.fingerprint !== accepted.fingerprint) {
						throw new ActorError('key_conflict', 'This key already admitted a different message.');
					}
					return { address, version, key, sequence: prior.sequence };
				}
				if (row.blocked) {
					throw new ActorError('blocked', 'Resolve the blocked actor head before admitting new messages.');
				}
				const time = row.alarm_at === null ? undefined : await now(tx);
				const due = row.alarm_at !== null && time !== undefined && row.alarm_at <= time;
				const { next, ready } = due ? await promote(tx, address, row, time, key) : row;
				// The alarm must stay admitted even if this command cannot follow it.
				if (next - row.head >= tables.MaximumPending) return new ActorError('backlog', 'The actor mailbox is full.');
				const reserved = !due && row.alarm_at !== null ? 1 : 0;
				if (next + reserved > maximumSequence) {
					return new ActorError('retention', 'The actor has exhausted its queue positions.');
				}
				await sql.execute(tx, statements.append(accepted, next));
				await sql.execute(tx, statements.admit(address, next + 1, row.head === next ? time ?? await now(tx) : ready));
				return { address, version, key, sequence: next };
			});
			if (result instanceof ActorError) throw result;
			return result;
		},
		async status(input) {
			const ticket = TicketSchema.parse(input);
			if (ticket.sequence > maximumSequence) return { type: 'missing' };
			const read = (tx: sql.Executor) => sql.one(tx, statements.status(ticket));
			const row = route ? await transaction(ticket.address.scope, read) : await read(database);
			if (row === undefined) return { type: 'missing' };
			if (row.skipped) return { type: 'skipped' };
			if (row.expired) return { type: 'expired' };
			return row.status === 'committed' ? { type: 'committed', reply: row.reply } : { type: row.status };
		},
		async blocked(input) {
			const address = AddressSchema.parse(input);
			return await transaction(address.scope, async (tx) => {
				const row = await sql.one(tx, statements.lock(address));
				if (!row?.blocked) return undefined;
				const command = await sql.one(tx, statements.head(address, row.head));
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
			return await transaction(ticket.address.scope, async (tx) => {
				const row = await sql.one(tx, statements.lock(ticket.address));
				if (
					!row?.blocked || row.version !== ticket.version || row.head !== ticket.sequence ||
					row.generation !== generation
				) return false;
				const command = await sql.one(tx, statements.head(ticket.address, ticket.sequence));
				if (command?.key !== ticket.key || command.status !== 'blocked') return false;
				// Bound audit growth even when one head repeatedly lands back in quarantine.
				if (action === 'retry' && (await sql.rows(tx, statements.history(ticket, 0, 16))).length === 16) {
					throw new ActorError('retention', 'The actor head has exhausted its operator retry allowance.');
				}
				if (!await sql.one(tx, statements.repair(ticket, action))) return false;
				const time = await now(tx);
				const head = row.head + (action === 'skip' ? 1 : 0);
				await sql.execute(tx, statements.audit({ ticket, generation, action, operator, reason }, time));
				await sql.execute(tx, statements.resume(ticket.address, head, head < row.next ? time : null, generation + 1));
				return true;
			});
		},
		async history(input, options = {}) {
			const ticket = TicketSchema.parse(input);
			const after = CursorSchema.parse(options.after ?? 0);
			const limit = MaintenanceLimit.parse(options.limit ?? 100);
			if (ticket.sequence > maximumSequence) return [];
			const read = (tx: sql.Executor) => sql.rows(tx, statements.history(ticket, after, limit));
			return route ? await transaction(ticket.address.scope, read) : await read(database);
		},
		async compact(options) {
			const ticket = TicketSchema.parse(options.ticket);
			const limit = MaintenanceLimit.parse(options.limit ?? 100);
			if (ticket.sequence > maximumSequence) return 0;
			return await transaction(ticket.address.scope, async (tx) => {
				const row = await sql.one(tx, statements.lock(ticket.address));
				if (
					!row || row.version !== ticket.version || ticket.sequence >= row.head ||
					!await sql.one(tx, statements.status(ticket))
				) return 0;
				const batch = await sql.rows(tx, statements.compactable(ticket.address, ticket.sequence, limit));
				if (batch.length) {
					await sql.execute(
						tx,
						statements.compact(ticket.address, batch.map((entry) => entry.sequence)),
					);
				}
				return batch.length;
			});
		},
		async take(input, leaseMs) {
			const selection = SelectionSchema.parse(input);
			const duration = LeaseSchema.parse(leaseMs);
			return await transaction(selection.scope, async (tx) => {
				const due = await sql.one(tx, statements.due(selection));
				if (due?.alarm_at != null) {
					const { scope, kind, id } = due;
					const time = await now(tx);
					if (due.alarm_at <= time) await promote(tx, { scope, kind, id }, due, time);
				}
				const row = await sql.one(tx, statements.eligible(selection));
				if (row === undefined) return undefined;
				const address: Address = { scope: row.scope, kind: row.kind, id: row.id };
				const command = await sql.one(tx, statements.head(address, row.head));
				if (command?.status !== 'pending') throw new TypeError('Actor readiness does not identify a pending head.');
				const generation = GenerationSchema.parse(row.generation + 1);
				await sql.execute(tx, statements.lease(address, generation, await now(tx) + duration));
				return {
					ticket: { address, version: row.version, key: command.key, sequence: row.head },
					generation,
					...(route ? { routeRevision: route.revision } : {}),
					state: row.state,
					message: command.input,
				};
			});
		},
		async finish(input, value) {
			const ticket = TicketSchema.parse(input.ticket);
			const claim = { ...input, ticket, generation: GenerationSchema.parse(input.generation) };
			if (claim.routeRevision !== route?.revision) throw new routes.StaleRouteError(ticket.address.scope);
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
			return await transaction(ticket.address.scope, async (tx) => {
				const authorization = await guard(tx, claim);
				if (authorization === undefined) return false;
				if (alarm && authorization.row.next > maximumSequence) {
					throw new ActorError('retention', 'The actor has no queue position for the scheduled command.');
				}
				const saved = await sql.one(tx, statements.reply(ticket, reply));
				if (saved === undefined) return false;
				if (alarm !== undefined) await sql.execute(tx, statements.alarm(ticket.address, alarm, ticket.sequence));
				// The relay can see these only after the same transaction publishes the actor reply.
				if (box) { for (const message of messages) await box.append(tx, message); }
				// The next turn becomes visible only with the state and receipt that precede it.
				const head = ticket.sequence + 1;
				await sql.execute(
					tx,
					statements.advance(ticket.address, head, head < authorization.row.next ? authorization.time : null, state),
				);
				return true;
			});
		},
		async block(input) {
			const ticket = TicketSchema.parse(input.ticket);
			const claim = { ...input, ticket, generation: GenerationSchema.parse(input.generation) };
			if (claim.routeRevision !== route?.revision) throw new routes.StaleRouteError(ticket.address.scope);
			return await transaction(ticket.address.scope, async (tx) => {
				if (await guard(tx, claim) === undefined) return false;
				if (await sql.one(tx, statements.block(ticket)) === undefined) return false;
				await sql.execute(tx, statements.pause(ticket.address));
				return true;
			});
		},
	};
}
