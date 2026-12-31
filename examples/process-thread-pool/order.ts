/** A saved order uses one actor command key across all durable activity attempts. */
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as schema from '@okikio/schema';
import * as workflow from '@okikio/workflow';
import * as actors from '@okikio/workflow/actors';

/** The place where this example runs its activities. Each role of the drill supplies some of them. */
export const Local = engine.define({ id: 'packing.local' });
/** The stock of one article. It starts with 10 items, and refuses an order for more than it has. */
export const Stock = actors.define({
	kind: 'stock',
	version: '1',
	state: schema.number(),
	message: schema.number(),
	reply: schema.number(),
	initial: 10,
	receive(available, quantity) {
		if (quantity > available) throw new Error('Insufficient stock.');
		const remaining = available - quantity;
		return { state: remaining, reply: remaining };
	},
});
/** Capture changing business inputs once at admission so replay can use the original values. */
const Quote = schema.object({
	revision: schema.string(),
	observedAt: schema.string(),
	itemsPerBox: schema.number({ integer: true, minimum: 1, maximum: 10 }),
	artifact: schema.optional(schema.string()),
});
const Request = schema.object({
	id: schema.string(),
	quantity: schema.number({ integer: true, minimum: 1, maximum: 10 }),
	quote: schema.optional(Quote),
});
/** Take the items of an order out of the stock. Returns how many are left. */
export const Reserve = activity.define({
	id: 'stock.reserve',
	version: '1',
	input: Request,
	result: schema.number(),
	placement: engine.require(Local),
});
/** Calculate how many boxes an order needs. */
export const Plan = activity.define({
	id: 'order.pack',
	version: '1',
	input: Request,
	result: schema.number(),
	placement: engine.require(Local),
});
/** Reserve the items of one order and plan its boxes. It continues after a process or the database is lost. */
export const Packing = workflow.define({
	id: 'order.packing',
	version: '1',
	input: Request,
	result: schema.object({ remaining: schema.number(), boxes: schema.number() }),
	activities: [Reserve, Plan],
});
/** The steps of {@link Packing}. A retry uses the same keys, so the stock is reserved once. */
export const program = workflow.implement(Packing, function* (ctx) {
	const remaining = yield* activity.request(Reserve, ctx.input, { key: 'stock' });
	const boxes = yield* activity.request(Plan, ctx.input, { key: 'boxes' });
	return { remaining, boxes };
});

/** Short leases make a lost process observable in the drill. Use a production lease that covers actual latency. */
export const Policy = workflow.PolicySchema.parse({
	id: 'packing.policy',
	version: '1',
	limits: {
		inputBytes: 4096,
		resultBytes: 4096,
		historyBytes: 32768,
		pendingRoots: 4,
		reservedSuccessors: 0,
		pendingChildren: 0,
		pendingFinalizers: 0,
	},
	claims: { leaseMs: 800, renewEveryMs: 150, recoverEveryMs: 50 },
	activities: [Reserve, Plan].map((definition) => ({
		definition,
		maxAttempts: 8,
		deadlineMs: 15_000,
		retry: 'transient',
		delay: { initialMs: 50, maximumMs: 100 },
		recovery: 'retry',
		requires: [],
	})),
	workflows: [{ definition: Packing, maxInstructions: 4, requires: [] }],
	successors: [],
	finalizers: [],
	retention: { dedupeMs: 3_600_000, resultsMs: 3_600_000, auditMs: 3_600_000 },
});
