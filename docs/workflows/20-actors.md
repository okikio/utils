# 20 — Durable Actors

Use an actor when many requests change the same small piece of state and each caller needs the outcome of its own change.
For example, a cart's two concurrent additions must each observe the total that includes every earlier admitted addition.
Another cart can progress while the first is busy. An actor stores a current state and a mailbox. A workflow can carry
out longer-running work that waits on activities or external events.

## Submit a command and read its result

This example uses one process for the client and worker. Start a disposable PostgreSQL database and make its connection
URL available as `UTILS_TEST_DATABASE_URL`. Run the example with access to that variable, Postgres.js configuration
variables, and the database host. The setup call installs actor tables in the database named by that URL.

```ts
import process from 'node:process';
import postgresjs from 'postgres';
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';
import * as postgres from '@okikio/storage/actors/postgres';

const Cart = actors.define({
	kind: 'cart',
	version: '1',
	state: schema.number({ integer: true, minimum: 0 }),
	message: schema.object({ quantity: schema.number({ integer: true, minimum: 1 }) }),
	reply: schema.object({ total: schema.number({ integer: true, minimum: 0 }) }),
	initial: 0,
	receive(total, { quantity }) {
		const next = total + quantity;
		return { state: next, reply: { total: next } };
	},
});

const url = process.env.UTILS_TEST_DATABASE_URL;
if (!url) throw new Error('Set UTILS_TEST_DATABASE_URL to a disposable database.');
const database = postgresjs(url);
try {
	await postgres.migrate({ database });
	const store = postgres.open({ database });
	const scope = 'cart-example-' + crypto.randomUUID();
	const cart = actors.open(Cart, { store, scope, id: 'cart-42' });

	const ticket = await cart.submit({ quantity: 2 }, { key: 'add-item-1' });
	await actors.step(Cart, { store, scope });
	const result = await cart.wait(ticket, { signal: AbortSignal.timeout(5000) });
	if (result.type === 'committed') console.log(result.reply.total);
} finally {
	await database.end();
}
```

Save the example as `cart.ts` and run `node cart.ts` from a project with the three Utils packages and Postgres.js
installed. It prints `2` after PostgreSQL records the reply. The example creates a new scope each time you run it.

In a service, derive the scope and ID from the authorized request. Choose a retry key before sending the command, and
return the ticket once admission succeeds. Start workers independently. Their hosts determine which scopes and exact
definition versions each instance may serve.

## Recover after a timeout or replacement

A client can resubmit the same message with the same key if the admission response was lost. PostgreSQL finds the
original ticket and its ordinal. If a worker dies while holding the head, a replacement can claim it after lease expiry
and recompute the turn. Only the current generation can commit. If the worker dies after it commits, the client can
read the persisted reply without running the turn again.

On an idle result, a worker should wait a bounded poll interval before checking again. On shutdown, stop taking new
turns and let an active turn settle within the host's deadline. A killed process leaves the same durable head eligible
after its lease. `lost` means the worker no longer owns that head. A storage error during settlement can leave the outcome
unknown. Look up the ticket after the database becomes reachable. On `blocked`, log the ticket and the local cause in a
trusted operator channel. The store preserves the failed head and leaves its successors queued for investigation.

Applications own access control, worker scheduling, pool lifecycle and version deployment. The store owns admission
order and receipt durability. Keep an exact version available for actors pinned to it. For external work and operator
recovery, see [Actor effects and operations](./21-actor-effects.md).

| Admission error | Caller or operator action |
| --- | --- |
| `key_conflict` | Recover the original ticket by resubmitting the original command. Use a different key only for a new logical command. |
| `backlog` | Let workers drain pending turns and retry the same command key with a bounded backoff. |
| `blocked` | Inspect the worker's recorded cause for the failed head. An operator can retry or skip the observed generation. |
| `version` | Direct the request to the actor's pinned version. The change of a definition version cannot migrate an existing address. |
| `retention` | Use existing keys to read retained replies. Compaction removes receipt bodies and keeps the admission keys. |
| `payload` | Correct the value so its JSON can be stored within the documented bounds. |

## Schedule a cart reset

Use a reset command for the alarm's message. In this definition, submitting an add command with a deadline both adds
the quantity and sets the reset. Leaving the deadline out keeps the currently armed reset. The application chooses the
absolute deadline and sends it in the command, so a retried turn calculates the same result.

```ts
const CartWithReset = actors.define({
	kind: 'cart-with-reset',
	version: '1',
	state: schema.number({ integer: true, minimum: 0 }),
	message: schema.union([
		schema.object({ type: schema.literal('add'), quantity: schema.number({ integer: true, minimum: 1 }),
			resetAt: schema.optional(schema.number({ integer: true, minimum: 0 })) }),
		schema.object({ type: schema.literal('reset') }),
		schema.object({ type: schema.literal('keep') }),
	]),
	reply: schema.number({ integer: true, minimum: 0 }),
	initial: 0,
	receive(total, command) {
		if (command.type === 'reset') return { state: 0, reply: 0 };
		if (command.type === 'keep') return { state: total, reply: total, alarm: null };
		const next = total + command.quantity;
		return {
			state: next,
			reply: next,
			...(command.resetAt === undefined ? {} : {
				alarm: { at: command.resetAt, message: { type: 'reset' } as const },
			}),
		};
	},
});
```

Open this definition with the same PostgreSQL store. Submit an add with a `resetAt` deadline, then let a worker run the
add. Its receipt establishes that the alarm change and cart total committed together.

When the alarm becomes due, the next worker scan or new command admission can append it. The database clock decides
when it is due. Under the actor lock, the store assigns the alarm the next mailbox position, clears the armed slot,
and then allows any new ordinary command to follow it. Earlier admissions stay ahead. For example, if turn 8 is
already waiting when the alarm becomes due, the reset gets turn 9 and the next new command gets turn 10. Existing
retry keys return their saved tickets and consume no positions.

A `keep` turn cancels an armed reset if its change commits before promotion. If promotion already gave the reset
a position, it keeps that position through cancellation, replacement and worker restart. Each replacement applies to
one armed slot per actor. A due alarm can append with a full ordinary mailbox. Its position gives bounded ordering
behind earlier work. Actual execution time still depends on work ahead of it, worker polling, leases, and database
availability. Use the PostgreSQL adapter for these guarantees. Worker hosts must keep calling `step` even when the
actor has no ordinary traffic.

## Check the recovery and contention locally

Point these commands at a disposable PostgreSQL database. The recovery suite stops actual child processes at known
database boundaries. The benchmark checks each receipt and reports wall time to drain 24 pre-admitted commands through
four workers. It compares one hot actor with eight independent actors on the same database.

```sh
mise run test:postgres -- tests/workflows/actors.test.ts
mise run test:containers -- tests/workflows/actors.containers.test.ts
UTILS_BENCH_DATABASE_URL="$UTILS_TEST_DATABASE_URL" node bench/actors.bench.ts --check
UTILS_BENCH_DATABASE_URL="$UTILS_TEST_DATABASE_URL" node bench/actors.bench.ts --json
UTILS_BENCH_DATABASE_URL="$UTILS_TEST_DATABASE_URL" node bench/actor-alarms.bench.ts --check
UTILS_BENCH_DATABASE_URL="$UTILS_TEST_DATABASE_URL" node bench/actor-alarms.bench.ts
```

The container test uses pinned Node and PostgreSQL images. It upgrades a revision-one mailbox, kills the first worker
after it claims an alarm, and starts a second worker that commits that same alarm and the command behind it.

The alarm benchmark starts with 12 queued commands and drives 48 more through one or four concurrent producers.
It makes the alarm due under the database lock as producers submit. It records milliseconds from the start of the
deadline change to the alarm commit and to the end of the drain. The expected alarm position comes from the mailbox
ordinal at that boundary. Each sample checks the position and every reply. Connection setup, seeding, receipt checks,
and cleanup are outside the measurement.

See the [actor API](../../packages/workflow/actors/README.md) and the
[storage limits](../../packages/storage/actors/postgres/README.md) before writing a larger fixture.
