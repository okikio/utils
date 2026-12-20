/** Reserve inventory once, lose a compute process, then finish packing in its replacement. */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import { deepEqual, notEqual } from 'node:assert/strict';
import process from 'node:process';
import postgresjs from 'postgres';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as local from '@okikio/activity/local';
import * as resource from '@okikio/capability/resource';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as postgres from '@okikio/storage/actors/postgres';
import { ChannelClosedError } from '@okikio/worker/process/channel';
import * as workflow from '@okikio/workflow';
import * as actors from '@okikio/workflow/actors';
import { TicketSchema } from '@okikio/workflow/actors/store';
import * as dispatch from '@okikio/workflow/dispatch';
import * as history from '@okikio/workflow/history';
import { open, waitFor } from './client.ts';

const url = process.env.UTILS_TEST_DATABASE_URL;
if (!url) throw new Error('Set UTILS_TEST_DATABASE_URL to a disposable PostgreSQL database.');
const database = postgresjs(url, { max: 3, onnotice() {} });
await using cleanup = new AsyncDisposableStack();
cleanup.defer(() => database.end({ timeout: 2 }));
await postgres.migrate({ database });
const store = postgres.open({ database });
const scope = `packing-${crypto.randomUUID()}`;
const Stock = actors.define({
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
const inventory = actors.open(Stock, { store, scope, id: 'sku-9' });
const Local = engine.define({ id: 'packing-local' });
const Order = schema.object({
	id: schema.string(),
	quantity: schema.number({ integer: true, minimum: 1, maximum: 10 }),
});
const Result = schema.object({ remaining: schema.number(), boxes: schema.number() });
const Reserve = activity.define({
	id: 'stock.reserve',
	version: '1',
	input: Order,
	result: TicketSchema,
	placement: engine.require(Local),
});
const Read = activity.define({
	id: 'stock.read',
	version: '1',
	input: TicketSchema,
	result: schema.number(),
	placement: engine.require(Local),
});
const Plan = activity.define({
	id: 'order.pack',
	version: '1',
	input: Order,
	result: schema.number(),
	placement: engine.require(Local),
});

await using owner = context.create({ id: 'pack-order', signal: AbortSignal.timeout(20_000) });
let submissions = 0;
let planningRuns = 0;
const reserve = activity.implement(Reserve, {
	async run(ctx) {
		submissions++;
		return await inventory.submit(ctx.input.quantity, { key: `${ctx.input.id}:reserve` });
	},
});
const read = activity.implement(Read, {
	async run(ctx) {
		// The example drives one turn explicitly. Deployed actor workers claim work on their own.
		await actors.step(Stock, { scope, store });
		const result = await inventory.status(ctx.input);
		if (result.type !== 'committed') throw new Error(`Expected a committed reservation, got ${result.type}.`);
		return result.reply;
	},
});
const plan = activity.implement(Plan, {
	async run(ctx) {
		planningRuns++;
		await using original = await open(owner);
		const input = { quantity: ctx.input.quantity };

		// Stop only the demo child after it owns a thread lease. A real caller observes transport loss.
		const pending = original.transport.request(ctx, { type: 'plan', input, hold: 'restart-demo' });
		const outcome = pending.then((reply) => ({ reply }), (error: unknown) => ({ error }));
		await waitFor(ctx, original.transport, (status) => status.held === 1);
		original.handle.signal('SIGKILL');
		const exit = await original.handle.wait();
		const lost = await outcome;
		if (exit.signal !== 'SIGKILL' || !('error' in lost) || !(lost.error instanceof ChannelClosedError)) {
			throw new Error('Expected to lose the planning request with its process.');
		}

		// Only packing runs again. The actor already saved the reservation in PostgreSQL.
		await using replacement = await open(owner);
		notEqual(replacement.handle.pid, original.handle.pid);
		const reply = await replacement.transport.request(ctx, { type: 'plan', input });
		if (reply.type !== 'planned' || reply.plan.pid !== replacement.handle.pid || reply.plan.thread < 1) {
			throw new Error('The replacement did not complete packing on a thread.');
		}
		return reply.plan.boxes;
	},
});
const Packing = workflow.define({
	id: 'order.packing',
	version: '1',
	input: Order,
	result: Result,
	activities: [Reserve, Read, Plan],
});
const packing = workflow.implement(Packing, function* (ctx) {
	const ticket = yield* ctx.trigger(Reserve, ctx.input);
	const remaining = yield* ctx.trigger(Read, ticket);
	const boxes = yield* ctx.trigger(Plan, ctx.input);
	return { remaining, boxes };
});

await using resources = resource.create(resource.implementations(), { ctx: owner, host: {} });
await using jobs = dispatch.memory();
await using records = history.memory();
await using scheduler = workflow.scheduler({ activityDispatch: jobs, history: records });
await using executor = await workflow.executor({
	dispatch: jobs,
	engine: Local,
	hostId: 'packing',
	capacity: 1,
	provider: local.create({ engine: Local, implementations: [reserve, read, plan], resources }),
});
for (const pass of ['first', 'replay']) {
	await using run = await workflow.context({
		definition: Packing,
		runId: 'order-712',
		input: { id: 'order-712', quantity: 3 },
		ctx: owner,
	});
	const result = await workflow.run({ ctx: run, implementation: packing, scheduler });
	deepEqual({ remaining: result.remaining, boxes: result.boxes }, { remaining: 7, boxes: 2 });
	console.log(`${pass}: ${result.remaining} in stock, ${result.boxes} boxes`);
}
deepEqual({ submissions, planningRuns }, { submissions: 1, planningRuns: 1 });
console.log(`Actor submissions: ${submissions}; planning activity runs: ${planningRuns}`);
