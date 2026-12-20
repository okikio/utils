/** Typed behavior, durable admission and the storage boundary of one actor turn. @module */
import type { Value as JsonValue } from '@okikio/collection/record/json';
import type { Reader } from '@okikio/schema';
import type { EffectDefinition, EffectEncoded } from '@okikio/capability/effect';

/** Stable actor identity. Passing an address never confers application authorization. */
export interface Address {
	/** Application-established isolation boundary, such as a tenant. */
	readonly scope: string;
	/** Registered behavior shared by actors of this kind. */
	readonly kind: string;
	/** Stable instance ID within this scope and kind. */
	readonly id: string;
}

/** Bind one exact version to a synchronous, repeatable transition over JSON values. */
export interface Definition<State extends JsonValue, Message extends JsonValue, Reply extends JsonValue> {
	/** Actor kind shared by every instance of this definition. */
	readonly kind: string;
	/** Version of the state, input, reply and handler together. */
	readonly version: string;
	/** Validate state before it enters or leaves the turn. */
	readonly state: Reader<State, State>;
	/** Validate the input and produce the canonical logical message. */
	readonly message: Reader<Message, Message>;
	/** Validate a reply before the store can commit it. */
	readonly reply: Reader<Reply, Reply>;
	/** Starting state used only to initialize storage for an absent actor. */
	readonly initial: State;
	/** Exact effect definitions this actor may stage. */
	readonly effects?: readonly EffectDefinition[];
	/** Calculate the replacement state and reply. Repeatable work may run again after lease expiry. */
	readonly receive: (state: State, message: Message) => Transition<State, Message, Reply>;
}

/** One command the actor asks its store to admit at or after a deadline. */
export interface Schedule<Message = JsonValue> {
	/** Earliest admission time, in whole Unix epoch milliseconds. */
	readonly at: number;
	/** The command the worker receives after the work ahead of it finishes. */
	readonly message: Message;
}

/** Compatibility name for the scheduled command stored by the actor. */
export type Alarm<Message = JsonValue> = Schedule<Message>;

/** State and reply committed with one turn, plus optional scheduled work and effects. */
export interface Transition<State = JsonValue, Message = JsonValue, Reply = JsonValue> {
	/** State seen by the next turn. */
	readonly state: State;
	/** Durable outcome of the current turn. */
	readonly reply: Reply;
	/**
	 * Set one scheduled command. Pass null to clear it or omit the field to keep it.
	 * A command already admitted to the work queue keeps its position.
	 * @example Set a cart reset at an explicit Unix epoch deadline
	 * ```ts
	 * return { state: total, reply: total, schedule: { at: resetAt, message: { type: 'reset' } } };
	 * ```
	 */
	readonly schedule?: Schedule<Message> | null;
	/** Schedule one command using the older spelling. @deprecated Use schedule. */
	readonly alarm?: Alarm<Message> | null;
	/** Consequences to stage with the reply. The order fixes their identities within this turn. */
	readonly effects?: readonly EffectIntent[];
}

/** A checked effect request created by the actor authoring API. */
export interface EffectIntent {
	/** Exact declaration used to validate the effect value. */
	readonly definition: EffectDefinition;
	/** Prepare the outbox envelope with a key supplied by the actor runtime. */
	encode(key: string): Promise<EffectEncoded>;
}

/** Checked settlement reaching a store. Effects already have stable delivery keys. */
export interface Settlement extends Omit<Transition, 'effects' | 'schedule'> {
	/** Wire envelopes that must commit in the same transaction as the actor reply. */
	readonly effects?: readonly EffectEncoded[];
}
/** Stable receipt address returned once the command is durably admitted. */
export interface Ticket {
	/** Full actor identity, retained across worker replacement. */
	readonly address: Address;
	/** The exact handler version selected at admission. */
	readonly version: string;
	/** Application-supplied repeat key scoped to the actor. */
	readonly key: string;
	/** One-based admission order assigned by the storage authority. */
	readonly sequence: number;
}

/** Distinguish a durable admission from the committed or blocked outcome of the turn. */
export type Status<Reply> =
	| { readonly type: 'missing' }
	| { readonly type: 'pending' }
	| { readonly type: 'blocked' }
	| { readonly type: 'expired' }
	| { readonly type: 'skipped' }
	| { readonly type: 'committed'; readonly reply: Reply };

/** The subset of admitted actors an executor is allowed to select. */
export interface Selection {
	/** Scope assigned to this worker by the application. */
	readonly scope: string;
	/** Registered actor kind. */
	readonly kind: string;
	/** Exact version of the installed handler. */
	readonly version: string;
}

/** Checked admission passed to the storage owner after canonicalization. */
export interface Admission {
	/** Full identity to which this command belongs. */
	readonly address: Address;
	/** Exact version to pin on first admission or match thereafter. */
	readonly version: string;
	/** Logical request key scoped to the address. */
	readonly key: string;
	/** Canonical message identity used to reject changed duplicates. */
	readonly fingerprint: string;
	/** Checked command for the handler. */
	readonly message: JsonValue;
	/** Seed state for a previously absent actor. */
	readonly initial: JsonValue;
}

/** Permission to finish one head while its generation and database-clock lease remain current. */
export interface Claim {
	/** Storage routing revision held at claim time, where the store uses route fencing. */
	readonly routeRevision?: number;
	/** Exact head ticket selected by the store. */
	readonly ticket: Ticket;
	/** Generations advance even when a previous owner never finishes. */
	readonly generation: number;
	/** State after every earlier committed turn on this actor. */
	readonly state: JsonValue;
	/** Command admitted at the head's ordinal. */
	readonly message: JsonValue;
}

/** Host-independent store contract. The application owns connections, migration and authorization. */
export interface Store {
	/**
	 * True when finish atomically updates the armed slot and the store can promote a due
	 * alarm through take, or before a later ordinary admission through submit.
	 */
	readonly alarms?: true;
	/** True when finish can stage effects in the same transaction as the actor state. */
	readonly effects?: true;
	/** Atomically assign a position or return the prior ticket for the same key and message. */
	submit(admission: Admission): Promise<Ticket>;
	/** Read only the supplied admission's outcome. A different ticket cannot observe it. */
	status(ticket: Ticket): Promise<Status<JsonValue>>;
	/** Claim at most one actor head under the supplied finite lease in milliseconds. */
	take(selection: Selection, leaseMs: number): Promise<Claim | undefined>;
	/**
	 * Commit state, reply and any alarm change together. A replaced or expired owner gets false.
	 * Use a retention ActorError only for a known refusal before writing any of the turn.
	 */
	finish(claim: Claim, value: Settlement): Promise<boolean>;
	/** Block the current head on a handler defect, provided the claim still owns it. */
	block(claim: Claim): Promise<boolean>;
}

/** Outcome of asking a worker to execute one eligible turn. */
export type Turn =
	| { readonly type: 'idle' }
	| { readonly type: 'committed'; readonly ticket: Ticket }
	| { readonly type: 'lost'; readonly ticket: Ticket }
	| { readonly type: 'blocked'; readonly ticket: Ticket; readonly cause: unknown };
