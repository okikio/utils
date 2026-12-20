# 21 — Actor effects and operations

Suppose a cart accepts an order and needs to start a fulfillment workflow. The cart replies when its state and the
request to start fulfillment commit. Fulfillment can still be pending. The relay retries that request if its worker
dies, and the workflow client uses the saved effect key to return the same workflow reference.

An **alarm** sends a message back to the same actor on or after a deadline. For example, an alarm can reset an inactive
cart. An **effect** asks a separate receiver to do work after a turn commits. The cart can ask for fulfillment and arm a
reset in the same turn. The reset competes for a position in the cart mailbox. Fulfillment has its own retry and
completion rules.

## Stage an effect and deliver it

The following definition adds a number to a cart and records the new total as an effect. Use the same PostgreSQL pool
for actor settlement and the outbox on one database home. The outbox and actor schema are installed explicitly.

```ts
import process from 'node:process';
import postgresjs from 'postgres';
import * as actors from '@okikio/workflow/actors';
import * as effects from '@okikio/capability/effect';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as postgres from '@okikio/storage/actors/postgres';
import * as outbox from '@okikio/storage/outbox/postgres';
import * as delivery from '@okikio/storage/outbox/effect';

const Total = effects.define({ id: 'cart.total.v1', value: schema.number() });
const Cart = actors.define({
	kind: 'cart',
	version: '1',
	state: schema.number(),
	message: schema.number(),
	reply: schema.number(),
	initial: 0,
	effects: [Total],
	receive(total, quantity) {
		const next = total + quantity;
		return { state: next, reply: next, effects: [actors.effect(Total, next)] };
	},
});

const url = process.env.UTILS_TEST_DATABASE_URL;
if (!url) throw new Error('Set UTILS_TEST_DATABASE_URL to a disposable PostgreSQL database.');
const database = postgresjs(url, { onnotice() {} });
try {
	await postgres.migrate({ database });
	await outbox.migrate({ database });
	await database`create table if not exists cart_effect_example (key text primary key, total double precision)`;
	const scope = crypto.randomUUID();
	const policy = { namespace: scope };
	const store = postgres.open({ database, outbox: policy });
	const box = outbox.open({ database, ...policy });
	const cart = actors.open(Cart, { scope, id: 'cart-42', store });
	const ticket = await cart.submit(7, { key: 'add-item' });
	await actors.step(Cart, { scope, store });
	const result = await cart.status(ticket);
	if (result.type !== 'committed') throw new Error('Expected the committed cart reply.');
	console.log(result.reply);

	const save = effects.implement(Total, async (_, occurrence) => {
		await database`insert into cart_effect_example values (${occurrence.key}, ${occurrence.value})
			on conflict do nothing`;
	});
	await using ctx = context.create({ id: 'cart-relay' });
	const batch = await delivery.dispatch(ctx, box, [save], { limit: 8 });
	console.log(batch.accepted);
} finally {
	await database.end();
}
```

Save this as `cart-effect.ts` and run `node cart-effect.ts` with the imported packages installed. It prints `7` for
the cart reply and `1` for the acknowledged delivery. The sink uses one insert with a unique key because that insert
is the entire consequence. For a receiver with additional writes, commit the receiver's key and those writes in its
own transaction. For a workflow receiver, call its client with a fixed authorized scope and `key: occurrence.key`.
After a lost response, the same key must resolve to the same workflow reference.

## Follow the work through the hosts

| Owner | Responsibility |
| --- | --- |
| Actor worker | Call `actors.step` for the authorized scope and exact definition version. The short turn calculates state and effects. PostgreSQL fences the current claim and commits state, reply, alarm changes, and effect envelopes together. |
| Outbox relay | Call `dispatch` with a bounded batch and exact effect handlers. It borrows a pool, retries failed deliveries, and acknowledges only with a live claim. Keep polling when no ingress requests arrive. |
| Workflow and activity workers | Accept a durable workflow through its client, then run saved instructions and activities using their own worker and resource lifetimes. A receiver can respond once the workflow is accepted. |
| Worker thread or child process | Run application work in the host selected by the workflow or deployment owner. The controller keeps the database pool and commit authority. A process can disappear while its durable work remains recoverable. |
| Container | Starts and stops one or more of those processes. Deployment owns pools, credentials, worker readiness, and shutdown deadlines. |

Effect identities include the actor address, version, committed ordinal, and effect position. Keep the effect list
deterministic across retries. A turn can stage up to 16 effects. Separate effects can be retried and delivered
independently. Use a single effect that starts a workflow when later steps must wait for earlier ones.
When the outbox is full, its refusal rolls back the turn and all of its effect inserts. The actor ticket stays
pending. Restore capacity and let the lease expire before a worker tries again. A storage or transport failure may
also leave an unknown outcome. Read the original ticket before responding with a new logical command.

### Recover from a relay failure

A relay can disappear after the receiver commits and before acknowledgement. A new relay reuses the effect key after
lease expiry. Acknowledging a stale claim fails. When repeated delivery exhausts its budget, use the outbox's paged
inspection and audited redrive after reconciling the receiver's result. Use a namespace reserved for these producers
and set its bounds consistently across every pool that serves it.

## Retain receipts and repair actors

An actor keeps its admission keys so a delayed retry cannot apply the same command again. Call `store.compact({ ticket, limit: 100 })` after the application has
decided which replies it no longer needs. It removes selected finished inputs and replies through that ticket in
bounded batches. Repeating a compacted command with the same key returns the original ticket and status `expired`.
Changed input still conflicts. A skipped turn keeps its `skipped` disposition. The key and fingerprint stay
reserved, so compaction frees payload space while the lifetime admission ceiling still applies.

Use `store.blocked(address)` from an authorized operator service after you have the failed head's diagnostic.
Pass the returned ticket and generation to `store.repair` with `action: 'retry'` or `action: 'skip'` plus the
authenticated operator ID and reason. Retry keeps the head in its place. Skip advances it without running the
transition or writing a reply. Either decision records an audit entry and fences the old generation. If another
operator repairs it first, `repair` returns false. Inspect again before making another decision. Each head permits
up to 16 audited retries. `store.history` pages its audit by generation.

The actor and relay have separate retention clocks. Compact actor receipts according to the client's response
window. Retire acknowledged outbox rows according to the relay and sink's reconciliation policy. Actor compaction
leaves pending deliveries alone, and pruning a completed outbox row cannot cause a retried actor command to stage it
again. Keep sink deduplication records for as long as a relay or recovery run can repeat that effect.

## Route a scope to one database home

Resolve the authorized scope once at ingress and use the same route for receipt reads, actor polling, maintenance,
and the outbox relay. Separate PostgreSQL homes can keep the same schema and namespace names. Keep their pools and
outboxes separate. The two-home container test checks that a ticket queried at the other home is missing and its
relay cannot see the effect. Route ownership must stay fixed while a scope is active. Moving it requires a fenced
handoff of accepted work and outstanding effects.

With a cached route map and existing pools, a warm receipt read uses one route lookup and one database query to its
home. Pool counts grow with the number of homes a process actually opens. If every one of `R` replicas opens up to
`P` connections to each of `H` homes, the configured aggregate ceiling is `R × H × P`. Cold directory lookup,
connection establishment, pool queueing, and failover have different costs. These verification runs use local
containers and PostgreSQL.

SQLite is a candidate for a local home with actor state and outbox in the same database file. Its single concurrent
writer and WAL locality require a separate adapter with short write transactions, bounded busy retries, and the
same fencing and restart checks. This implementation supplies the PostgreSQL adapter.
[SQLite transactions](https://www.sqlite.org/lang_transaction.html) · [SQLite WAL](https://www.sqlite.org/wal.html)

## Run the proof locally

```sh
mise run test:postgres -- tests/workflows/actors.test.ts tests/workflows/actors-effects.postgres.test.ts
mise run test:containers -- tests/workflows/actors.containers.test.ts tests/workflows/actors-shards.containers.test.ts
mise run test:containers -- tests/workflows/postgres/failover.containers.test.ts
UTILS_BENCH_DATABASE_URL="$UTILS_TEST_DATABASE_URL" node bench/actor-effects.bench.ts --check
UTILS_BENCH_DATABASE_URL="$UTILS_TEST_DATABASE_URL" node bench/actor-effects.bench.ts
```

The benchmark stages one effect for each of 24 pre-admitted commands. It times settlement and delivery separately
with relay batch limits of one and eight. The sink performs a real database transaction. Each sample verifies all
actor replies, sink rows, receipt keys, and outbox acknowledgements. Migrations, admission, final checks, and
cleanup are outside the measured intervals.

The worker recovery drill keeps PostgreSQL fixed, kills a worker holding a hot actor's alarm, and admits more
commands while a replacement connects over a delayed TCP link. It checks every hot receipt in order and checks that
an independent actor completes before the hot lease clears.

The failover drill kills a synchronous PostgreSQL primary and keeps it stopped during standby promotion. It verifies
that a cached primary route rejects new actor admissions and outbox acknowledgements. The promoted database retains
both acknowledged tickets. The replacement relay retries an effect whose independent sink already committed, and
the sink records one consequence for that delivery key. Both drills write measurements under `.tmp/tests/recovery`.
Repeat the scenarios on staging hosts in the chosen regions to measure real network and platform behavior.
