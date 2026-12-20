/** JSON and address admission shared by the typed API and its storage adapter. @module */
import * as schema from '@okikio/schema';
import type { Value as JsonValue } from '@okikio/collection/record/json';
import type { Address, Selection, Ticket } from './types.ts';
import type { Alarm } from './types.ts';

/** Persist PostgreSQL-compatible text without permitting blank identities. */
export const NameSchema: schema.Reader<string, string> = schema.string({
	minLength: 1,
	maxLength: 128,
	// PostgreSQL text rejects NUL and cannot round-trip unpaired UTF-16 surrogates.
	// deno-lint-ignore no-control-regex
	pattern: /^(?=.*\S)[^\u0000\p{Surrogate}]+$/su,
});

/** Read all three components of a stable actor address. */
export const AddressSchema: schema.Reader<Address, Address> = schema.object({
	scope: NameSchema,
	kind: NameSchema,
	id: NameSchema,
});

/** Read the exact scope and definition a worker is configured to serve. */
export const SelectionSchema: schema.Reader<Selection, Selection> = schema.object({
	scope: NameSchema,
	kind: NameSchema,
	version: NameSchema,
});

/** Read a complete ticket without narrowing its ordinal to one store's retention policy. */
export const TicketSchema: schema.Reader<Ticket, Ticket> = schema.object({
	address: AddressSchema,
	version: NameSchema,
	key: NameSchema,
	sequence: schema.number({ integer: true, minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
});

/** Read a finite actor lease in whole milliseconds. */
export const LeaseSchema: schema.Reader<number, number> = schema.number({
	integer: true,
	minimum: 1,
	maximum: 60_000,
});

/** Read one alarm after the actor's message schema has checked its payload. */
const AlarmInput = schema.object({
	at: schema.number({ integer: true, minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	message: schema.define(json),
});
/** Capture a portable alarm before writing it to storage. */
export const AlarmSchema: schema.Reader<Alarm> = schema.define((value) => AlarmInput.parse(value));

/** Reasons the current actor contract or admission bounds refused an operation. */
export type ErrorCode = 'version' | 'key_conflict' | 'backlog' | 'retention' | 'blocked' | 'payload';

/** Stable error for a caller deciding whether to retry the same message. */
export class ActorError extends Error {
	/** Reason a store or the public API refused the operation. */
	readonly code: ErrorCode;

	/** Report a stable reason and a description for the caller. */
	constructor(code: ErrorCode, message: string) {
		super(message);
		this.name = 'ActorError';
		this.code = code;
	}
}

const JsonSchema = schema.json({ maximumDepth: 48, maximumNodes: 16_384, maximumStringCodeUnits: 65_536 });
const encoder = new TextEncoder();

/** Capture a detached bounded value. PostgreSQL JSONB cannot persist escaped NUL characters. */
export function json(value: unknown): JsonValue {
	const copy = JsonSchema.parse(value);
	const encoded = JSON.stringify(copy, (key, field: unknown) => {
		if (
			!key.isWellFormed() || key.includes('\0') ||
			(typeof field === 'string' && (!field.isWellFormed() || field.includes('\0')))
		) throw new ActorError('payload', 'Actor JSON requires Unicode text without NUL characters.');
		return field;
	});
	if (encoder.encode(encoded).byteLength > 65_536) {
		throw new ActorError('payload', 'Actor JSON exceeds 65536 UTF-8 bytes.');
	}
	return copy;
}

export type {
	Address,
	Admission,
	Alarm,
	Claim,
	EffectIntent,
	Schedule,
	Selection,
	Settlement,
	Status,
	Store,
	Ticket,
	Transition,
} from './types.ts';
export type { EffectDefinition, EffectEncoded } from '@okikio/capability/effect';
export type { JsonValue } from '@okikio/schema';
