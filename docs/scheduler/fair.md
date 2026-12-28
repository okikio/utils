# Share workers fairly between tenants

A worker pool serves many customers. Without a rule, the customer that queues the most work gets the most workers, and
a customer with one urgent job waits behind everyone's backlog. `@okikio/scheduler/fair` decides who goes next so that
each tenant gets a share in proportion to its weight. It also keeps hard limits, such as "at most 5 jobs at once for
this team" or "at most 2 requests per second to this host".

It decides order only. It does not run jobs, retry them or save them. Take items, run them yourself, then settle each
lease when the work ends.

## Give departments their own shares

A company `acme` has two departments. Sales queues 100 jobs, support queues 10. Support should still get half of the
company's turns, and the company as a whole should get the same turns as another customer, `zed`.

Run from this checkout after `mise run prepare`. Save the block as `departments.ts` at the checkout root and use
`mise exec -- deno run departments.ts`.

```ts runnable=departments.ts
import * as fair from '@okikio/scheduler/fair';

const scheduler = fair.create<string>({ capacity: { slot: 8 } });
for (let i = 0; i < 100; i++) {
  scheduler.add({ id: `sales-${i}`, scope: 'acme/sales', value: 'quote' });
}
for (let i = 0; i < 10; i++) {
  scheduler.add({ id: `support-${i}`, scope: 'acme/support', value: 'ticket' });
}
for (let i = 0; i < 10; i++) {
  scheduler.add({ id: `zed-${i}`, scope: 'zed', value: 'report' });
}

const counts: Record<string, number> = {};
for (let turn = 0; turn < 8; turn++) {
  const [lease] = scheduler.take({}, 1);
  counts[lease!.item.scope] = (counts[lease!.item.scope] ?? 0) + 1;
  // The job ran for 50 ms. Settling frees its slot and corrects its charge.
  scheduler.settle(lease!, 50);
}
console.log(JSON.stringify(Object.fromEntries(Object.entries(counts).sort())));
```

Expected output:

```text output
{"acme/sales":2,"acme/support":2,"zed":4}
```

`acme` and `zed` have equal weight, so each gets 4 of 8 turns. Inside `acme`, sales and support split its 4 turns.

## Give a tenant more, or hold it back

```ts
import * as fair from '@okikio/scheduler/fair';
const scheduler = fair.create<string>({ capacity: { slot: 8 } });
scheduler.configure('acme', { weight: 3000 }); // three times zed's share while both have work
scheduler.configure('acme/sales', { maxActive: 2 }); // at most 2 sales jobs at once
scheduler.configure('zed', { rate: { perSecond: 1, burst: 5 } }); // 1 start per second on average
scheduler.configure('acme', { inherit: { maxActive: 4 } }); // each acme department: at most 4 at once
scheduler.configureConstraint('host:example.com', { maxActive: 2 }); // across all tenants
```

A limit on a parent always applies to its children: a child cannot set a higher one. When something waits,
`scheduler.explain(id)` names the first thing that holds it back: a limit, a constraint key, missing capacity, a sibling
that goes first, or the items ahead of it.

## Priority without starvation

Items ask for a band from 1 (first) to 5 (last), default 3. Bands share the workers 64:16:4:2:1, so band 5 still runs
while band 1 is busy. A scope may use bands above 3 only after `configure(scope, { topBand: 1 })`; a higher request is
lowered and `explain()` reports it. With `bands: 'strict'`, band 1 always goes first and a waiting item moves up one band
every `promoteAfterMs`.

Every 16th pick also takes the oldest runnable item if it has waited more than 60 seconds, so a job that weights or
bands keep behind still starts. Change this with `sweep: { every, ageLimitMs }`.

## Choose the right part

| Need | Use |
| --- | --- |
| Who goes next among many tenants | `fair` |
| Whether the units a job needs are free now | [`capacity`](./capacity.md) |
| How many callbacks run at once in one place | [`concurrency`](./concurrency.md) |
| Keep accepted work across restarts | [`queue`](./queue.md) or the PostgreSQL workflow store |
