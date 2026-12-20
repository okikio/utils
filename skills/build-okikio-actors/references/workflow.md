# Reuse a reservation when a workflow replays

The workflow asks the inventory actor to reserve two items. It saves the ticket as the first activity's result.
A second activity uses the ticket to retrieve the inventory balance. Replay uses the saved results.

This example uses in-memory SQLite and workflow history to demonstrate the handoff in one process. Keep the same
command key when retrying an activity. In production, use a SQLite file or PostgreSQL for the actor and durable
workflow history for the workflow. Run actor workers independently from the workflow executor.

```ts runnable
import { DatabaseSync } from 'node:sqlite';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as local from '@okikio/activity/local';
import * as resource from '@okikio/capability/resource';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as sqlite from '@okikio/storage/actors/sqlite';
import * as workflow from '@okikio/workflow';
import * as actors from '@okikio/workflow/actors';
import * as placement from '@okikio/workflow/actors/placement';
import { TicketSchema } from '@okikio/workflow/actors/store';
import * as dispatch from '@okikio/workflow/dispatch';
import * as history from '@okikio/workflow/history';

const scope = 'shop';
const Stock = actors.define({
  kind: 'stock',
  version: '1',
  state: schema.number(),
  message: schema.number(),
  reply: schema.number(),
  initial: 10,
  receive(available, quantity) {
    if (quantity > available) throw new Error('Insufficient inventory');
    return { state: available - quantity, reply: available - quantity };
  },
});

using database = new DatabaseSync(':memory:');
sqlite.migrate({ database });
const store = sqlite.open({ database });
const inventory = actors.open(Stock, { store, scope, id: 'sku-9' });
const worker = placement.create(Stock, {
  lanes: [{ scope, tenant: ['retail', 'inventory'], resolve: () => store }],
});
const Local = engine.define({ id: 'local' });

const Request = schema.object({ order: schema.string(), quantity: schema.number({ integer: true, minimum: 1 }) });
const Submit = activity.define({
  id: 'stock.submit',
  version: '1',
  input: Request,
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

let submissions = 0;
const submit = activity.implement(Submit, {
  async run(ctx) {
    submissions++;
    return await inventory.submit(ctx.input.quantity, { key: `${ctx.input.order}:reserve:sku-9` });
  },
});
const read = activity.implement(Read, {
  async run(ctx) {
    // A production actor worker runs this step independently.
    await worker.step();
    const result = await inventory.status(ctx.input);
    if (result.type !== 'committed') throw new Error(`Reservation receipt is ${result.type}.`);
    return result.reply;
  },
});
const Reserve = workflow.define({
  id: 'stock.reserve',
  version: '1',
  input: Request,
  result: schema.number(),
  activities: [Submit, Read],
});
const reserve = workflow.implement(Reserve, function* (ctx) {
  const ticket = yield* ctx.trigger(Submit, ctx.input);
  return yield* ctx.trigger(Read, ticket);
});

await using parent = context.create({ id: 'stock-demo' });
await using resources = resource.create(resource.implementations(), { ctx: parent, host: {} });
await using jobs = dispatch.memory();
await using records = history.memory();
await using scheduler = workflow.scheduler({ activityDispatch: jobs, history: records });
await using executor = await workflow.executor({
  dispatch: jobs,
  engine: Local,
  hostId: 'inventory',
  capacity: 1,
  provider: local.create({ engine: Local, implementations: [submit, read], resources }),
});
for (const pass of ['first', 'replay']) {
  await using run = await workflow.context({
    definition: Reserve,
    runId: 'order-712',
    input: { order: 'order-712', quantity: 2 },
    ctx: parent,
  });
  console.log(pass, await workflow.run({ ctx: run, implementation: reserve, scheduler }));
}
console.log('Submissions:', submissions);
```

```text output
first 8
replay 8
Submissions: 1
```

If a production workflow restarts before saving the first activity's result, it can call the activity again with
the same order ID and quantity. The actor store returns the already admitted ticket. If the actor worker has not
committed yet, let the workflow retry reading or wait for a durable event. Charging the order belongs to another
activity with its own stable key.

In a sharded deployment, resolve the store in each activity using the ticket's scope or the request's tenant.
Resolve it again before observing a receipt when the directory changes. The workflow keeps the ticket and the
original command key across retries. The placement worker selects a tenant before it claims a turn, then keeps
the same store through commit. See the [placement guide](placement.md) for who owns the directory and routing fence.
