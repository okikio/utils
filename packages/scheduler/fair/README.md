# `@okikio/scheduler/fair`

Imagine two customers share one pool of workers. Customer A queues 10,000 jobs, then customer B queues one. With a
plain first-in, first-out queue, B's job waits behind all 10,000. `fair` gives each customer a share of the workers
instead, so B's job runs within the next couple of picks.

Work is grouped by a **scope**: a `/` path such as `acme/sales/emea`. Every prefix of a scope is a tenant, so `acme`,
`acme/sales` and `acme/sales/emea` each get a share among their siblings. The scheduler treats the segments as opaque
names; you decide what each level means.

```text
                         root
              ┌───────────┼───────────┐
           band 1      band 3       band 5         priority bands: weights 64:16:4:2:1
                     ┌────┴────┐
                   acme       zed                  each takes picks in proportion to its weight
                 ┌───┴───┐
             acme/sales   .                        "." holds items queued at acme itself
```

## Share one pool between two tenants

After the [checkout setup](../../../README.md#work-on-the-repository), run `mise run prepare` from the root. Save the
next block as `example.ts` at that root, then run `mise exec -- deno run example.ts`.

```ts runnable
import * as fair from '@okikio/scheduler/fair';
const scheduler = fair.create<string>({ capacity: { slot: 4 } });
for (let i = 0; i < 1000; i++) {
  scheduler.add({ id: `a${i}`, scope: 'acme', value: 'bulk import' });
}
scheduler.add({ id: 'z0', scope: 'zed', value: 'one report' });
const leases = scheduler.take({}, 2);
console.log(leases.map((lease) => lease.item.id).join(' '));
// Settle each lease when its work ends; the held time corrects its charge.
for (const lease of leases) scheduler.settle(lease, 100);
const why = scheduler.explain('a5');
if (why.state === 'queued') console.log(JSON.stringify(why.blocked));
```

Expected output:

```text output
a0 z0
{"reason":"queue","ahead":4}
```

`zed` ran second although it arrived last. `explain()` says why `a5` waits: four older items of its own scope go
first.

## The model

| Term | Meaning |
| --- | --- |
| Scope | 1 to 8 segments joined by `/`, at most 256 characters. `parseScope()` checks the rules and throws `ScopeError` |
| Weight | A node's share among its siblings that have work waiting, in milli-units: 1000 is 1.0 |
| Band | Priority 1 (first) to 5 (last), default 3. With weighted bands, band 5 still runs. A scope's `topBand` (default 3) is the highest priority it may use; a higher request is lowered and `explain()` reports it |
| Lane | What a holder can run, such as `chromium`. A holder walks only into scopes with work in its lanes |
| Class | `continue` work (of runs that already started) goes before `start` work in one scope |
| Demand | Units an item holds while it runs, such as `{ slot: 1, proxy: 2 }`. Its cost is its largest share of any dimension |
| Lease | A taken item. `settle(lease, heldMs)` ends it and corrects its charge toward the time it really used |

### How a pick works

Each node keeps a **pass**. A pick starts at the root and, at each level, enters the child with the smallest pass. Taking
an item adds `cost / weight` (scaled) to the pass of every node on its path, so a node with twice the weight is entered
twice as often. Weight changes apply to the next pick.

- **No saved credit.** A node that was idle compares as at least its parent's current pass, so it gets its share at
  once but no burst for the time it was idle.
- **Dead ends.** When a child has nothing runnable (paused, at a limit, or no work in the holder's lanes), the pick
  marks it and tries the next child. One blocked subtree never stops the pick.
- **Items at inner scopes.** Items queued at `acme` while `acme/sales` also has work sit in `acme`'s implicit child
  `.`, which competes with `acme/sales` like any child.
- **Ties** go to the child with the older waiting item, then to a fixed hash of its path. Every caller computes the
  same order.
- **Age sweep.** Every 16th pick takes the oldest runnable item instead, if it has waited more than 60 seconds. It is
  still charged. Set `sweep: { every, ageLimitMs }`, or `every: 0` to turn it off.

### Limits

`configure(scope, policy)` sets a node's policy. Limits stack: every node on the path is checked, so a child limit above
its parent's never takes effect. A field a node does not set comes from the nearest ancestor's `inherit`.

| Field | Effect |
| --- | --- |
| `weight` | 1 to 1,000,000, default 1000 |
| `maxActive` | Most leases under this node at once |
| `rate` | GCRA: `perSecond` on average, `burst` at once after idle time |
| `topBand` | Highest priority band the scope may use |
| `paused` | Hold every item under this node |
| `floor` | Share of the parent's leases (per mille) below which this node goes first. Siblings' floors sum to at most 1000 |
| `ceiling` | Share of the parent's leases above which this node waits while a sibling below its ceiling has work. Nothing is preempted |

`configureConstraint(key, policy)` limits work across scopes by a shared key, such as `host:example.com`. An item lists
up to 4 keys in `constraints`.

### Bounds

- Backlogged siblings get their weighted share: the tests check within 2% over 100,000 picks on random trees.
- A branch that starts waiting is picked within one pick per sibling that ties with it at each level.
- A limit can hold a node as long as the limit holds. `explain()` names it: `paused`, `maxActive`, `rate`,
  `constraint`, or `capacity`. Otherwise it names the sibling that goes first (`share`) or the items ahead (`queue`).

## Costs and limits of this implementation

Everything is in memory and synchronous. A pick looks at every child of each node on its path, so its cost grows with
the number of siblings: about 8 µs with 10 sibling scopes and 80 µs with 1,000 on one level (see `mod.bench.ts`).
Nodes stay in memory after their scope empties. It is the reference for a durable version in the PostgreSQL workflow
store, which is not built yet.

## Read further

- [Contract](./mod.ts) and [types](./types.ts)
- [Scope rules](./scope.ts)
- [Capacity admission](../capacity/README.md) reserves the units that `demand` describes
