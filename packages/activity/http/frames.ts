import * as schema from '@okikio/schema';
import type { ActivityAttemptType } from '@okikio/workflow';
import * as transport from '../transport.ts';

const NameSchema = schema.string({ minLength: 1, maxLength: 256 });
const SessionSchema = schema.string({ minLength: 32, maxLength: 64 });
const CountSchema = schema.number({ integer: true, minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
/** Session and attempt fences are present on every frame and control message. */
const FenceSchema = {
	/** Unpredictable per-start correlation token; never a durable identity or URL segment. */
	session: SessionSchema,
	/** Scheduler claim identity; a different claim cannot settle this session's calls. */
	claimId: NameSchema,
	/** Registration generation rejects messages from a replaced live registration. */
	generation: CountSchema,
};
const HelloSchema = schema.object({ type: schema.literal('hello'), ...FenceSchema });
const CallSchema = schema.object({
	type: schema.literal('call'),
	...FenceSchema,
	callId: CountSchema,
	request: schema.unknown(),
});
const TerminalSchema = schema.object({ type: schema.literal('terminal'), ...FenceSchema, result: schema.unknown() });
/** Validate the set of frames accepted on the duplex transport. */
const FrameSchema = schema.union([HelloSchema, CallSchema, TerminalSchema]);
const ReplySchema = schema.object({
	type: schema.literal('reply'),
	...FenceSchema,
	callId: CountSchema,
	reply: schema.unknown(),
	failed: schema.optional(schema.literal(true)),
});
const CancelSchema = schema.object({ type: schema.literal('cancel'), ...FenceSchema });
/** Validate incoming session control messages. */
const ControlSchema = schema.union([ReplySchema, CancelSchema]);
/** Session identity required to reject stale messages. */
type Fence = schema.Output<typeof HelloSchema>;

/** One unresolved reverse call; deletion occurs before resolving to reject duplicates atomically. */
interface Pending {
	readonly type: transport.HostCallType['type'];
	readonly resolve: (reply: transport.HostReplyType) => void;
	readonly reject: (reason: unknown) => void;
	readonly settled: Promise<void>;
}
/** State belongs to exactly one start response and is never reused after retirement. */
interface Session {
	readonly attempt: ActivityAttemptType;
	readonly controller: AbortController;
	readonly pending: Map<number, Pending>;
	readonly done: Promise<void>;
}
export { ControlSchema, type Fence, FrameSchema, type Pending, type Session };
