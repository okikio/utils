/** Messages for this example only. The subprocess accepts neither actor tickets nor database credentials. */
import * as schema from '@okikio/schema';
import type { Output } from '@okikio/schema/types';
import * as channel from '@okikio/worker/process/channel';
import * as thread from '@okikio/worker/thread';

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

export const host = channel.protocol({ request: Request, response: Response });
export const planner = thread.protocol({ request: Pick, response: Plan });
export type Request = Output<typeof Request>;
export type Response = Output<typeof Response>;
