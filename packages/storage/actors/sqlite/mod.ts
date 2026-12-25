/**
 * Keep a Durable Actor's state, work queue, scheduled command, and receipts in a local SQLite database.
 * Use one file per write authority and let any local worker with a connection process its eligible actors.
 * @module
 */
import * as schema from '@okikio/schema';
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
import type { Address, Admission, Claim, JsonValue, Ticket } from '@okikio/workflow/actors/store';
import type { ActorStore, Decision } from '../types.ts';
import { maximumSequence } from '../limits.ts';
import { install, maximumPending, revision, upgrade } from './schema.ts';

export type { ActorStore, Blocked, Decision, Repair } from '../types.ts';
export type { Address, JsonValue, Schedule, Store, Ticket } from '@okikio/workflow/actors/store';
export { fromWasm, type WasmDatabase } from './wasm.ts';

/** Values passed to SQLite statements. Actor JSON travels as text. */
export type Parameter = string | number | null;

/** Synchronous statement operations provided by Node, Deno, and Bun SQLite connections. */
export interface Statement {
	/** Return one row, or a nullish value when none matches. */
	get(...parameters: Parameter[]): unknown;
	/** Return rows in the order requested by the statement. */
	all(...parameters: Parameter[]): unknown[];
	/** Execute one statement and report the number of rows it changed. */
	run(...parameters: Parameter[]): { readonly changes: number | bigint };
}

/** A borrowed synchronous SQLite connection with ordinary numeric results. */
export interface Database {
	/** Open a prepared statement for a fixed query with positional parameters. */
	prepare(statement: string): Statement;
	/** Execute static setup or transaction-control SQL. */
	exec(statement: string): unknown;
	/**
	 * Run `operation` in one write transaction and return its value. Set it only for a host that refuses `BEGIN`, such
	 * as a Cloudflare Durable Object. The name is not `transaction`, because `bun:sqlite` and `better-sqlite3` have a
	 * method of that name that returns a function and runs nothing.
	 */
	atomic?<Value>(operation: () => Value): Value;
}

/** Options for explicit setup and opening of the actor store. */
export interface Options {
	/** Keep the connection open while the store is in use. Close it after joining its workers. */
	readonly database: Database;
}

interface ActorRow extends Address {
	version: string;
	state: string;
	head: number;
	next: number;
	generation: number;
	ready: number | null;
	blocked: 0 | 1;
	due: number | null;
	scheduled: string | null;
	schedule_sequence: number | null;
}

interface WorkRow {
	key: string;
	fingerprint: string;
	sequence: number;
	status: 'pending' | 'blocked' | 'committed' | 'expired' | 'skipped';
	message: string | null;
	reply: string | null;
}

const position = 'scope = ? AND kind = ? AND id = ?';
const serving = 'scope = ? AND kind = ? AND version = ?';
const maximumGeneration = Number.MAX_SAFE_INTEGER;
const generationNumber = schema.number({ integer: true, minimum: 1, maximum: maximumGeneration });
const fingerprint = schema.string({ pattern: /^1:[a-f0-9]{64}$/u });
const limitNumber = schema.number({ integer: true, minimum: 1, maximum: 100 });
const afterNumber = schema.number({ integer: true, minimum: 0, maximum: maximumGeneration });
const actionName = schema.oneOf(['retry', 'skip']);

function addressOf({ scope, kind, id }: Address): [string, string, string] {
	return [scope, kind, id];
}

/** Acquire the writer before reading a queue position or checking a lease. Never hold it across async work. */
function write<Value>(database: Database, operation: () => Value): Value {
	if (database.atomic) return database.atomic(operation);
	database.exec('BEGIN IMMEDIATE');
	try {
		const result = operation();
		database.exec('COMMIT');
		return result;
	} catch (error) {
		try {
			database.exec('ROLLBACK');
		} catch (rollback) {
			throw new AggregateError(
				[error, rollback],
				'SQLite actor transaction failed and rollback could not be confirmed.',
			);
		}
		throw error;
	}
}

/** Install this adapter's own tables. Call once at startup, before creating workers. */
export function migrate({ database }: Options): void {
	write(database, () => {
		const names = ['utils_actor_version', 'utils_actor_states', 'utils_actor_work', 'utils_actor_repairs'];
		const tables = database.prepare(`
			SELECT COUNT(*) AS count FROM sqlite_schema WHERE type = 'table' AND name IN (?, ?, ?, ?)
		`).get(...names) as { count: number | bigint };
		if (Number(tables.count) === 0) {
			database.exec(install);
			return;
		}
		const existing = Number(tables.count) === names.length
			? database.prepare('SELECT revision FROM utils_actor_version WHERE id = 1').get() as { revision: number } | null
			: undefined;
		if (existing?.revision === 1) {
			database.exec(upgrade);
			return;
		}
		if (existing?.revision !== revision) throw new TypeError('SQLite actor schema revision is unknown or incomplete.');
	});
}

/**
 * Borrow a migrated connection. The application picks the SQLite driver and owns the connection.
 * A local file can serve many actor IDs. In a browser Worker, adapt an open SQLite Wasm
 * connection with {@link fromWasm}. The store itself does not open any files.
 *
 * @example
 * ```ts
 * import { DatabaseSync } from 'node:sqlite';
 * import * as sqlite from '@okikio/storage/actors/sqlite';
 *
 * using database = new DatabaseSync(':memory:');
 * sqlite.migrate({ database });
 * const store = sqlite.open({ database });
 * // Pass store to actors.open() and actors.step().
 * ```
 */
export function open({ database }: Options): ActorStore {
	const row = (address: Address): ActorRow | null | undefined =>
		database.prepare(`SELECT * FROM utils_actor_states WHERE ${position}`).get(...addressOf(address)) as
			| ActorRow
			| null;

	const work = (ticket: Ticket): WorkRow | null | undefined =>
		database.prepare(`
			SELECT w.* FROM utils_actor_work AS w JOIN utils_actor_states AS a USING (scope, kind, id)
			WHERE w.scope = ? AND w.kind = ? AND w.id = ? AND a.version = ? AND w.sequence = ? AND w.key = ?
		`).get(...addressOf(ticket.address), ticket.version, ticket.sequence, ticket.key) as WorkRow | null;

	/** Read SQLite's clock inside the acquired write transaction before comparing expiry. */
	const now = (): number =>
		(database.prepare(`
			SELECT CAST(strftime('%s', 'now') AS INTEGER) * 1000
			     + CAST(substr(strftime('%f', 'now'), 4, 3) AS INTEGER) AS time
		`).get() as { time: number }).time;

	/** Store raw JSON text through parameters so numeric and null values round-trip unchanged. */
	const append = (address: Address, sequence: number, key: string, identity: string, message: string): void => {
		database.prepare(
			'INSERT INTO utils_actor_work (scope, kind, id, sequence, key, fingerprint, message) VALUES (?, ?, ?, ?, ?, ?, ?)',
		)
			.run(...addressOf(address), sequence, key, identity, message);
	};

	/** A due command gets a position before new work, even when the ordinary queue is full. */
	const promote = (current: ActorRow, time: number, incoming?: string): ActorRow => {
		if (current.scheduled === null || current.schedule_sequence === null || current.next > maximumSequence) {
			throw new TypeError('A due actor command needs a payload and reserved queue position.');
		}
		const prefix = `alarm:${current.schedule_sequence}`;
		const existing = database.prepare(`SELECT 1 FROM utils_actor_work WHERE ${position} AND key = ?`);
		const address = addressOf(current);
		let key = prefix;
		for (let suffix = 1; key === incoming || existing.get(...address, key); suffix++) key = `${prefix}:${suffix}`;
		append(current, current.next, key, prefix, current.scheduled);
		const ready = current.head === current.next ? time : current.ready;
		const next = current.next + 1;
		database.prepare(`UPDATE utils_actor_states SET next = ?, ready = ?, due = NULL, scheduled = NULL,
			schedule_sequence = NULL WHERE ${position}`).run(next, ready, ...address);
		return { ...current, next, ready, due: null, scheduled: null, schedule_sequence: null };
	};

	/** Verify the exact ticket, generation, and expiry while the connection still owns the writer. */
	const held = (claim: Claim, time: number): ActorRow | undefined => {
		const current = row(claim.ticket.address);
		if (
			!current || current.blocked || current.version !== claim.ticket.version ||
			current.head !== claim.ticket.sequence || current.generation !== claim.generation ||
			current.ready === null || current.ready <= time || work(claim.ticket)?.status !== 'pending'
		) return;
		return current;
	};

	return {
		alarms: true,
		async submit(input: Admission) {
			const address = AddressSchema.parse(input.address);
			const version = NameSchema.parse(input.version), key = NameSchema.parse(input.key);
			const identity = fingerprint.parse(input.fingerprint);
			const message = JSON.stringify(json(input.message)), initial = JSON.stringify(json(input.initial));
			const fields = addressOf(address);
			const result = write(database, () => {
				let current = row(address);
				if (!current) {
					database.prepare('INSERT INTO utils_actor_states (scope, kind, id, version, state) VALUES (?, ?, ?, ?, ?)')
						.run(...fields, version, initial);
					current = row(address)!;
				}
				if (current.version !== version) {
					throw new ActorError('version', 'The stored actor has a different definition version.');
				}
				const saved = database.prepare(
					`SELECT sequence, fingerprint FROM utils_actor_work WHERE ${position} AND key = ?`,
				)
					.get(...fields, key) as Pick<WorkRow, 'sequence' | 'fingerprint'> | null;
				if (saved) {
					if (saved.fingerprint !== identity) {
						throw new ActorError('key_conflict', 'This key already admitted different work.');
					}
					return { address, version, key, sequence: saved.sequence };
				}
				if (current.blocked) {
					throw new ActorError('blocked', 'Resolve the blocked actor head before admitting new work.');
				}
				const time = now();
				if (current.due !== null && current.due <= time) current = promote(current, time, key);
				// Commit any due command even if ordinary admission must wait for queue capacity.
				if (current.next - current.head >= maximumPending) {
					return new ActorError('backlog', 'The actor work queue is full.');
				}
				if (current.next + Number(current.due !== null) > maximumSequence) {
					return new ActorError('retention', 'The actor has exhausted its queue positions.');
				}
				append(address, current.next, key, identity, message);
				database.prepare(`UPDATE utils_actor_states SET next = ?, ready = ? WHERE ${position}`)
					.run(current.next + 1, current.head === current.next ? time : current.ready, ...fields);
				return { address, version, key, sequence: current.next };
			});
			if (result instanceof ActorError) throw result;
			return result;
		},
		async status(input) {
			const saved = work(TicketSchema.parse(input));
			if (!saved) return { type: 'missing' };
			return saved.status === 'committed'
				? { type: 'committed', reply: JSON.parse(saved.reply!) as JsonValue }
				: { type: saved.status };
		},
		async take(input, leaseMs) {
			const { scope, kind, version } = SelectionSchema.parse(input);
			const duration = LeaseSchema.parse(leaseMs);
			return write(database, () => {
				const time = now();
				const due = database.prepare(`SELECT * FROM utils_actor_states WHERE ${serving}
					AND blocked = 0 AND due <= ? ORDER BY due, id LIMIT 1`).get(scope, kind, version, time) as ActorRow | null;
				if (due) promote(due, time);
				const current = database.prepare(`SELECT * FROM utils_actor_states WHERE ${serving}
					AND ready <= ? ORDER BY ready, id LIMIT 1`).get(scope, kind, version, time) as ActorRow | null;
				if (!current) return;
				const fields = addressOf(current);
				const head = database.prepare(
					`SELECT key, message, status FROM utils_actor_work WHERE ${position} AND sequence = ?`,
				)
					.get(...fields, current.head) as Pick<WorkRow, 'key' | 'message' | 'status'> | null;
				if (!head || head.status !== 'pending' || head.message === null) {
					throw new TypeError('SQLite actor readiness has no pending work.');
				}
				const generation = generationNumber.parse(current.generation + 1);
				database.prepare(`UPDATE utils_actor_states SET generation = ?, ready = ? WHERE ${position}`)
					.run(generation, time + duration, ...fields);
				return {
					ticket: { address: { scope, kind, id: current.id }, version, key: head.key, sequence: current.head },
					generation,
					state: JSON.parse(current.state) as JsonValue,
					message: JSON.parse(head.message) as JsonValue,
				};
			});
		},
		async finish(input, value) {
			const ticket = TicketSchema.parse(input.ticket);
			const claim = { ...input, ticket, generation: generationNumber.parse(input.generation) };
			const state = JSON.stringify(json(value.state)), reply = JSON.stringify(json(value.reply));
			const alarm = value.alarm == null ? value.alarm : AlarmSchema.parse(value.alarm);
			if (value.effects?.length) throw new TypeError('The SQLite actor store cannot stage durable effects.');
			return write(database, () => {
				const time = now(), current = held(claim, time);
				if (!current) return false;
				if (alarm && current.next > maximumSequence) {
					throw new ActorError('retention', 'No queue position can be reserved for the scheduled command.');
				}
				const fields = addressOf(ticket.address);
				database.prepare(
					`UPDATE utils_actor_work SET status = 'committed', reply = ? WHERE ${position} AND sequence = ?`,
				)
					.run(reply, ...fields, ticket.sequence);
				if (alarm !== undefined) {
					database.prepare(
						`UPDATE utils_actor_states SET due = ?, scheduled = ?, schedule_sequence = ? WHERE ${position}`,
					)
						.run(
							alarm?.at ?? null,
							alarm === null ? null : JSON.stringify(alarm.message),
							alarm === null ? null : ticket.sequence,
							...fields,
						);
				}
				const head = ticket.sequence + 1;
				database.prepare(`UPDATE utils_actor_states SET state = ?, head = ?, ready = ? WHERE ${position}`)
					.run(state, head, head < current.next ? time : null, ...fields);
				return true;
			});
		},
		async block(input) {
			const ticket = TicketSchema.parse(input.ticket);
			const claim = { ...input, ticket, generation: generationNumber.parse(input.generation) };
			return write(database, () => {
				if (!held(claim, now())) return false;
				const fields = addressOf(ticket.address);
				database.prepare(`UPDATE utils_actor_work SET status = 'blocked' WHERE ${position} AND sequence = ?`)
					.run(...fields, ticket.sequence);
				database.prepare(`UPDATE utils_actor_states SET blocked = 1, ready = NULL WHERE ${position}`).run(...fields);
				return true;
			});
		},
		async blocked(input) {
			const address = AddressSchema.parse(input);
			const found = database.prepare(`
				SELECT a.version, a.head, a.generation, w.key
				FROM utils_actor_states AS a
				JOIN utils_actor_work AS w USING (scope, kind, id)
				WHERE a.scope = ? AND a.kind = ? AND a.id = ? AND a.blocked = 1
					AND w.sequence = a.head AND w.status = 'blocked'
			`).get(...addressOf(address)) as { version: string; head: number; generation: number; key: string } | null;
			return found
				? {
					ticket: { address, version: found.version, key: found.key, sequence: found.head },
					generation: found.generation,
				}
				: undefined;
		},
		async repair(input) {
			const ticket = TicketSchema.parse(input.ticket), generation = generationNumber.parse(input.generation);
			const action = actionName.parse(input.action);
			const operator = NameSchema.parse(input.operator), reason = NameSchema.parse(input.reason);
			return write(database, () => {
				const current = row(ticket.address);
				if (
					!current?.blocked || current.generation !== generation || current.head !== ticket.sequence ||
					work(ticket)?.status !== 'blocked'
				) return false;
				const fields = addressOf(ticket.address);
				const arguments_ = [...fields, ticket.sequence] as const;
				const attempts = database.prepare(
					`SELECT COUNT(*) AS count FROM utils_actor_repairs WHERE ${position} AND sequence = ?`,
				)
					.get(...arguments_) as { count: number };
				if (action === 'retry' && attempts.count >= 16) {
					throw new ActorError('retention', 'The actor head has exhausted its operator retry allowance.');
				}
				const time = now(), head = current.head + Number(action === 'skip');
				database.prepare('INSERT INTO utils_actor_repairs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
					.run(...arguments_, generation, action, operator, reason, time);
				database.prepare(`UPDATE utils_actor_work SET status = ? WHERE ${position} AND sequence = ?`)
					.run(action === 'skip' ? 'skipped' : 'pending', ...arguments_);
				database.prepare(
					`UPDATE utils_actor_states SET head = ?, ready = ?, generation = ?, blocked = 0 WHERE ${position}`,
				)
					.run(head, head < current.next ? time : null, generationNumber.parse(generation + 1), ...fields);
				return true;
			});
		},
		async history(input, options = {}) {
			const ticket = TicketSchema.parse(input), after = afterNumber.parse(options.after ?? 0);
			const limit = limitNumber.parse(options.limit ?? 100);
			return database.prepare(`
				SELECT r.generation, r.action, r.operator, r.reason, r.at FROM utils_actor_repairs AS r
				JOIN utils_actor_states AS a USING (scope, kind, id)
				JOIN utils_actor_work AS w USING (scope, kind, id, sequence)
				WHERE r.scope = ? AND r.kind = ? AND r.id = ? AND a.version = ? AND r.sequence = ? AND w.key = ?
					AND r.generation > ? ORDER BY r.generation LIMIT ?
			`).all(...addressOf(ticket.address), ticket.version, ticket.sequence, ticket.key, after, limit) as Decision[];
		},
		async compact(options) {
			const ticket = TicketSchema.parse(options.ticket), limit = limitNumber.parse(options.limit ?? 100);
			return write(database, () => {
				const current = row(ticket.address), fields = addressOf(ticket.address);
				if (!current || ticket.sequence >= current.head || !work(ticket)) return 0;
				return Number(
					database.prepare(`
					UPDATE utils_actor_work SET reply = NULL, message = NULL,
						status = CASE status WHEN 'committed' THEN 'expired' ELSE status END
					WHERE ${position} AND sequence IN (
						SELECT sequence FROM utils_actor_work WHERE ${position} AND sequence <= ?
							AND (status = 'committed' OR (status = 'skipped' AND message IS NOT NULL))
						ORDER BY sequence LIMIT ?
					)
				`).run(...fields, ...fields, ticket.sequence, limit).changes,
				);
			});
		},
	};
}
