/** Typed actor-head statements. Admission, lease, and settlement share the same lock order. @module */
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import type { JsonValue } from '@okikio/schema';
import type { Address, Admission, Alarm, Selection, Ticket } from '@okikio/workflow/actors/store';
import { actors, messages, repairs } from './schema.ts';
import type { Repair } from './mod.ts';

const a = actors.c;
const m = messages.c;
const statementTime = sql.declare('statement_timestamp', [], types.timestamptz);
const floor = sql.declare('floor', [types.double], types.double);
const cutoff = floor(sql.fn.epochMilliseconds(statementTime())).cast(types.long);

function actor(address: Address) {
	return sql.and(a.scope.eq(address.scope), a.kind.eq(address.kind), a.id.eq(address.id));
}

function message(address: Address) {
	return sql.and(m.scope.eq(address.scope), m.kind.eq(address.kind), m.id.eq(address.id));
}

/** A shared statement timeout leaves connection and pool lifetime with the application. */
export function timeout(milliseconds: number): sql.Statement<{ value: string }> {
	return sql.select({ value: sql.fn.setLocal('statement_timeout', String(milliseconds)) });
}

/** Use database time after acquiring the head lock. */
export const clock: sql.Statement<{ now: number }> = sql.select({
	now: sql.fn.epochMilliseconds(sql.fn.clockTimestamp()),
});

/** Let the primary key resolve concurrent first admissions before either assigns an ordinal. */
export function create(admission: Admission) {
	return sql.insert(actors, { ...admission.address, version: admission.version, state: admission.initial }).onConflict({
		target: [a.scope, a.kind, a.id],
		action: 'nothing',
	});
}

/** All operations that authorize a change lock the actor row before accessing its message. */
export function lock(address: Address) {
	return sql.select(a).from(actors).where(actor(address)).for();
}

/** Find a previous admission by its idempotency key. */
export function keyed(address: Address, key: string) {
	return sql.select({ sequence: m.sequence, fingerprint: m.fingerprint }).from(messages)
		.where(message(address), m.key.eq(key));
}

/** Fetch the message at the actor's current sequence. */
export function head(address: Address, sequence: number) {
	return sql.select({ key: m.key, input: m.input, status: m.status }).from(messages)
		.where(message(address), m.sequence.eq(sequence));
}

/** Insert a pending message at the allocated sequence number. */
export function append(admission: Pick<Admission, 'address' | 'key' | 'fingerprint' | 'message'>, sequence: number) {
	return sql.insert(messages, {
		...admission.address,
		key: admission.key,
		fingerprint: admission.fingerprint,
		sequence,
		input: admission.message,
		status: 'pending',
	});
}

/** Advance the admission sequence and record when the actor is ready. */
export function admit(address: Address, next: number, ready: number | null) {
	return sql.update(actors, { next, ready }).where(actor(address));
}

/** Look up the current state of a message by ticket. */
export function status(ticket: Ticket) {
	return sql.select({ status: m.status, reply: m.reply, expired: m.expired, skipped: m.skipped }).from(messages)
		.join(actors, sql.and(a.scope.eq(m.scope), a.kind.eq(m.kind), a.id.eq(m.id)))
		.where(message(ticket.address), m.sequence.eq(ticket.sequence), m.key.eq(ticket.key), a.version.eq(ticket.version));
}

/** Skip locked actor heads so holding A's first command can never expose A's successor. */
export function eligible(selection: Selection) {
	// Keep the cutoff in the indexed column's bigint type so future leases stay outside the scan.
	return sql.select(a).from(actors).where(
		a.scope.eq(selection.scope),
		a.kind.eq(selection.kind),
		a.version.eq(selection.version),
		a.ready.lte(cutoff),
	).orderBy(a.ready, a.id).limit(1).for({ skipLocked: true });
}

/** Both promotion paths lock the actor before consuming the current alarm generation. */
export function due(selection: Selection) {
	return sql.select(a).from(actors).where(
		a.scope.eq(selection.scope),
		a.kind.eq(selection.kind),
		a.version.eq(selection.version),
		a.alarm_at.lte(cutoff),
		// Match the partial-index predicate even when PostgreSQL uses a generic prepared plan.
		sql.not(a.blocked),
	).orderBy(a.alarm_at, a.id).limit(1).for({ skipLocked: true });
}

/** Clear the armed slot or record the scheduling turn as its generation. */
export function alarm(address: Address, value: Alarm | null, generation: number) {
	return sql.update(actors, {
		alarm_at: value?.at ?? null,
		alarm_input: value?.message ?? null,
		alarm_generation: value === null ? null : generation,
	}).where(actor(address));
}

/** Record the worker's time-limited claim on this actor. */
export function lease(address: Address, generation: number, expires: number) {
	return sql.update(actors, { generation, ready: expires }).where(actor(address));
}

/** Save the outcome for the addressed message. */
export function reply(ticket: Ticket, value: JsonValue) {
	return sql.update(messages, { status: 'committed', reply: value }).where(
		message(ticket.address),
		m.sequence.eq(ticket.sequence),
		m.key.eq(ticket.key),
		m.status.eq('pending'),
	).returning({ sequence: m.sequence });
}

/** Move the actor past the processed message. */
export function advance(address: Address, head: number, ready: number | null, state: JsonValue) {
	return sql.update(actors, { state, head, ready }).where(actor(address));
}

/** Mark the message as blocked so it cannot advance normally. */
export function block(ticket: Ticket) {
	return sql.update(messages, { status: 'blocked' }).where(
		message(ticket.address),
		m.sequence.eq(ticket.sequence),
		m.key.eq(ticket.key),
		m.status.eq('pending'),
	).returning({ sequence: m.sequence });
}

/** Suspend processing for the selected actor. */
export function pause(address: Address) {
	return sql.update(actors, { blocked: true, ready: null }).where(actor(address));
}

/** Select a bounded batch of finished payloads that an operator may discard. */
export function compactable(address: Address, through: number, limit: number) {
	return sql.select({ sequence: m.sequence }).from(messages).where(
		message(address),
		m.sequence.lte(through),
		m.status.eq('committed'),
		sql.not(m.expired),
	).orderBy(m.sequence).limit(limit);
}

/** Keep identity and disposition after removing the input and receipt bodies. */
export function compact(address: Address, sequences: readonly number[]) {
	return sql.update(messages, { input: null, reply: null, expired: true })
		.where(message(address), m.sequence.in(sequences));
}

/** Rearm the same head or mark its terminal skip without publishing a fabricated reply. */
export function repair(ticket: Ticket, action: Repair['action']) {
	return sql.update(messages, {
		status: action === 'retry' ? 'pending' : 'committed',
		skipped: action === 'skip',
	}).where(message(ticket.address), m.sequence.eq(ticket.sequence), m.key.eq(ticket.key), m.status.eq('blocked'))
		.returning({ sequence: m.sequence });
}

/** Restore eligibility and fence the failed attempt before releasing the actor lock. */
export function resume(address: Address, head: number, ready: number | null, generation: number) {
	return sql.update(actors, { blocked: false, head, ready, generation }).where(actor(address));
}

/** Record the repair beside the actor before publishing the new head. */
export function audit(decision: Repair, at: number) {
	return sql.insert(repairs, {
		...decision.ticket.address,
		sequence: decision.ticket.sequence,
		generation: decision.generation,
		action: decision.action,
		operator: decision.operator,
		reason: decision.reason,
		at,
	});
}

/** Read the decision history for an authorized actor turn. */
export function history(ticket: Ticket, after: number, limit: number) {
	const r = repairs.c;
	return sql.select({ generation: r.generation, action: r.action, operator: r.operator, reason: r.reason, at: r.at })
		.from(repairs).join(
			messages,
			sql.and(
				r.scope.eq(m.scope),
				r.kind.eq(m.kind),
				r.id.eq(m.id),
				r.sequence.eq(m.sequence),
			),
		).join(actors, sql.and(a.scope.eq(m.scope), a.kind.eq(m.kind), a.id.eq(m.id)))
		.where(
			message(ticket.address),
			m.sequence.eq(ticket.sequence),
			m.key.eq(ticket.key),
			a.version.eq(ticket.version),
			r.generation.gt(after),
		)
		.orderBy(r.generation).limit(limit);
}
