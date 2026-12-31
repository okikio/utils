/** Messages for this example only. The subprocess accepts neither actor tickets nor database credentials. */
import * as schema from '@okikio/schema';
import type { Output } from '@okikio/schema/types';
import * as channel from '@okikio/worker/process/channel';
import * as thread from '@okikio/worker/thread';

/** The most planning threads that the host starts. A larger number in a resize request is refused. */
export const maximum = 4;
const Count = schema.number({ integer: true, minimum: 0 });
const Limit = schema.number({ integer: true, minimum: 1, maximum });
const Pick = schema.object({
	quantity: schema.number({ integer: true, minimum: 1, maximum: 10 }),
	itemsPerBox: schema.optional(schema.number({ integer: true, minimum: 1, maximum: 10 })),
});
const Plan = schema.object({ pid: Count, thread: Count, boxes: Count });
const Request = schema.union([
	schema.object({ type: schema.literal('plan'), input: Pick, hold: schema.optional(schema.string()) }),
	schema.object({ type: schema.literal('release'), hold: schema.string() }),
	schema.object({ type: schema.literal('resize'), limit: Limit }),
	schema.object({ type: schema.literal('status') }),
	schema.object({ type: schema.literal('drain') }),
]);
const Response = schema.union([
	schema.object({ type: schema.literal('planned'), plan: Plan }),
	schema.object({ type: schema.literal('busy') }),
	schema.object({ type: schema.literal('released') }),
	schema.object({ type: schema.literal('resized'), limit: Limit }),
	schema.object({ type: schema.literal('drained') }),
	schema.object({
		type: schema.literal('status'),
		mode: schema.union([schema.literal('ready'), schema.literal('resizing'), schema.literal('draining')]),
		limit: Limit,
		active: Count,
		threads: Count,
		held: Count,
	}),
]);

/** Messages between the client and the host process. Both sides check each message against these schemas. */
export const host = channel.protocol({ request: Request, response: Response });
/** One planning job for a thread: how many items go in, and how many boxes come out. */
export const planner = thread.protocol({ request: Pick, response: Plan });
/** A message from the client: plan an order, change the number of threads, ask for the state, or finish. */
export type Request = Output<typeof Request>;
/** A message from the host. `busy` means that every thread has work, so the client can try again. */
export type Response = Output<typeof Response>;
