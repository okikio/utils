/**
 * Address an actor, submit a checked message and recover its committed reply.
 * The application runs workers and chooses the store that owns command order and durability.
 * @module
 */
import * as schema from '@okikio/schema';
import * as effects from '@okikio/capability/effect';
import type { EffectDefinition, EffectValueInput } from '@okikio/capability/effect';
import type { Value as JsonValue } from '@okikio/collection/record/json';
import { observe, pause } from '../client.ts';
import { fingerprint } from '../execution.ts';
import type { Definition, EffectIntent, Selection, Settlement, Status, Store, Ticket, Turn } from './types.ts';
import {
	ActorError,
	AddressSchema,
	AlarmSchema,
	json,
	LeaseSchema,
	NameSchema,
	SelectionSchema,
	TicketSchema,
} from './store.ts';

export { ActorError } from './store.ts';
export type { ErrorCode } from './store.ts';
export type { JsonValue } from '@okikio/schema';
export type {
	Address,
	Admission,
	Alarm,
	Claim,
	Definition,
	EffectIntent,
	Schedule,
	Selection,
	Settlement,
	Status,
	Store,
	Ticket,
	Transition,
	Turn,
} from './types.ts';
export type { EffectDefinition, EffectEncoded, EffectValueInput } from '@okikio/capability/effect';

/** Validate the declarations while leaving handler execution and storage to the caller. */
export function define<State extends JsonValue, Message extends JsonValue, Reply extends JsonValue>(
	definition: Definition<State, Message, Reply>,
): Definition<State, Message, Reply> {
	NameSchema.parse(definition.kind);
	NameSchema.parse(definition.version);
	json(definition.state.parse(definition.initial));
	if (typeof definition.receive !== 'function') throw new TypeError('An actor needs a synchronous receive function.');
	return Object.freeze({
		...definition,
		...(definition.effects === undefined ? {} : { effects: Object.freeze([...definition.effects]) }),
	});
}

/** Describe a typed consequence without calling its receiver inside the actor's turn. */
export function effect<Effect extends EffectDefinition>(
	definition: Effect,
	value: EffectValueInput<Effect>,
): EffectIntent {
	return Object.freeze({
		definition,
		async encode(key: string) {
			return await effects.encode(await effects.create(definition, value, { key }));
		},
	});
}
/** A typed reference bound to one definition and address. */
export interface Actor<Message, Reply> {
	/** Accept one command. A matching key returns the original ticket, including after commit. */
	submit(message: Message, options: { readonly key: string }): Promise<Ticket>;
	/** Read the current durable outcome. */
	status(ticket: Ticket): Promise<Status<Reply>>;
	/** Poll until the turn has an outcome or the supplied observer deadline expires. */
	wait(
		ticket: Ticket,
		options: { readonly signal: AbortSignal; readonly intervalMs?: number },
	): Promise<Exclude<Status<Reply>, { type: 'pending' }>>;
}

const PollSchema = schema.number({ integer: true, minimum: 1, maximum: 60_000 });

/**
 * Make a handle for one actor address, such as the counter for invoice imports
 * in one workspace. Pass the store that owns its saved messages and state.
 * Call submit() to save a message and receive its ticket. Use that ticket with
 * status() or wait() to recover the committed reply, even if a worker restarts.
 *
 * Opening a handle validates the address and prepares the initial value in
 * memory. Start workers separately to run accepted messages.
 *
 * @example Add two items and recover the reply
 * ```ts
 * const cart = actors.open(Cart, { store, scope: 'shop', id: 'cart-42' });
 * const ticket = await cart.submit({ quantity: 2 }, { key: 'checkout:add:1' });
 * await actors.step(Cart, { store, scope: 'shop' });
 * const outcome = await cart.status(ticket);
 * if (outcome.type === 'committed') console.log(outcome.reply);
 * ```
 */
export function open<State extends JsonValue, Message extends JsonValue, Reply extends JsonValue>(
	definition: Definition<State, Message, Reply>,
	options: { readonly store: Store; readonly scope: string; readonly id: string },
): Actor<Message, Reply> {
	const address = AddressSchema.parse({ scope: options.scope, kind: definition.kind, id: options.id });
	const version = NameSchema.parse(definition.version);
	const { store } = options;
	const initial = json(definition.state.parse(definition.initial));
	const owned = (input: Ticket): Ticket => {
		const ticket = TicketSchema.parse(input);
		if (
			ticket.address.scope !== address.scope || ticket.address.kind !== address.kind ||
			ticket.address.id !== address.id || ticket.version !== version
		) throw new TypeError('This ticket belongs to a different actor or definition version.');
		return ticket;
	};
	const read = async (ticket: Ticket): Promise<Status<Reply>> => {
		const current = await store.status(ticket);
		return current.type === 'committed' ? { type: 'committed', reply: definition.reply.parse(current.reply) } : current;
	};
	return {
		async submit(input, options) {
			const key = NameSchema.parse(options.key);
			const message = json(definition.message.parse(input));
			return await store.submit({ address, version, key, message, initial, fingerprint: await fingerprint(message) });
		},
		async status(ticket) {
			return await read(owned(ticket));
		},
		async wait(input, { signal, intervalMs = 100 }) {
			PollSchema.parse(intervalMs);
			signal.throwIfAborted();
			// A caller may reuse a mutable ticket object while this observer is waiting.
			const ticket = owned(input);
			while (true) {
				signal.throwIfAborted();
				const current = await observe(read(ticket), signal);
				signal.throwIfAborted();
				if (current.type !== 'pending') return current;
				await pause(intervalMs, signal);
			}
		},
	};
}

/**
 * Run at most one turn. The handler calculates checked JSON outside any database transaction.
 * A store error while finishing can leave an unknown outcome. Let it propagate so the
 * caller reconciles through the ticket instead of treating the turn as a handler failure.
 *
 * @example Run a bounded turn in a worker that serves carts
 * ```ts
 * const turn = await actors.step(Cart, { store, scope: 'shop', leaseMs: 30_000 });
 * if (turn.type === 'blocked') console.error(turn.ticket, turn.cause);
 * ```
 */
export async function step<State extends JsonValue, Message extends JsonValue, Reply extends JsonValue>(
	definition: Definition<State, Message, Reply>,
	options: { readonly store: Store; readonly scope: string; readonly leaseMs?: number },
): Promise<Turn> {
	const selection: Selection = SelectionSchema.parse({
		scope: options.scope,
		kind: definition.kind,
		version: definition.version,
	});
	const claim = await options.store.take(selection, LeaseSchema.parse(options.leaseMs ?? 30_000));
	if (claim === undefined) return { type: 'idle' };
	const { ticket } = claim;
	let value: Settlement;
	try {
		// Synchronous readers reject thenables, even for a JavaScript consumer without static checks.
		const turn = schema.define(() =>
			definition.receive(
				definition.state.parse(claim.state),
				definition.message.parse(claim.message),
			)
		).parse(undefined);
		value = { state: json(definition.state.parse(turn.state)), reply: json(definition.reply.parse(turn.reply)) };
		if (turn.schedule !== undefined && turn.alarm !== undefined) {
			throw new TypeError('Set one scheduled command using schedule.');
		}
		const schedule = turn.schedule === undefined ? turn.alarm : turn.schedule;
		if (schedule !== undefined) {
			if (!options.store.alarms) throw new TypeError('This actor store does not support scheduled commands.');
			value = {
				...value,
				alarm: schedule === null ? null : AlarmSchema.parse({
					at: schedule.at,
					message: definition.message.parse(schedule.message),
				}),
			};
		}
		if (turn.effects?.length) {
			if (!options.store.effects) throw new TypeError('This actor store does not support effects.');
			if (turn.effects.length > 16) throw new RangeError('An actor turn can stage at most 16 effects.');
			const encoded = [];
			for (const [index, intent] of turn.effects.entries()) {
				if (!definition.effects?.includes(intent.definition)) throw new TypeError('Undeclared actor effect.');
				const key = await fingerprint([
					'actor-effect',
					ticket.address.scope,
					ticket.address.kind,
					ticket.address.id,
					ticket.version,
					ticket.sequence,
					index,
				]);
				const envelope = await intent.encode(key);
				if (envelope.id !== intent.definition.id || envelope.key !== key) throw new TypeError('Invalid actor effect.');
				encoded.push({ id: envelope.id, key, value: json(envelope.value) });
			}
			value = { ...value, effects: encoded };
		}
	} catch (cause) {
		return await options.store.block(claim) ? { type: 'blocked', ticket, cause } : { type: 'lost', ticket };
	}
	try {
		return await options.store.finish(claim, value) ? { type: 'committed', ticket } : { type: 'lost', ticket };
	} catch (cause) {
		// An explicit capacity refusal precedes any settlement write. Other errors can be ambiguous.
		if (!(cause instanceof ActorError) || cause.code !== 'retention') throw cause;
		return await options.store.block(claim) ? { type: 'blocked', ticket, cause } : { type: 'lost', ticket };
	}
}
