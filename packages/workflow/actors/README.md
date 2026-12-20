# Durable Actors

Give each cart, account, or device a stable address and a small piece of state. Submit a typed command and keep its
ticket. A worker processes that actor's commands in admission order. If the worker disappears or an HTTP request ends,
another worker can resume the actor and the caller can recover the reply from the same ticket.

## Install from npm

Add the [JSR registry mapping](../../../docs/maintenance/02-packaging.md#npm-registry-setup) to your project's `.npmrc`.
Install Workflow and Schema to run the counter example.

```sh
npm install @okikio/workflow@0.1.0 @okikio/schema@0.1.0
```

Install `@okikio/storage@0.1.0` to use the PostgreSQL adapter. The umbrella package exposes the same APIs at
`@okikio/utils/workflow/actors`, `@okikio/utils/workflow/actors/store`, and `@okikio/utils/storage/actors/postgres`.

## Define the turn

Define the state, command, and reply schemas together. Keep the receive function synchronous and repeatable. For example,
the counter calculates a new total from the previous total and one command.

```ts runnable
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';

const Counter = actors.define({
	kind: 'counter',
	version: '1',
	state: schema.number({ integer: true, minimum: 0 }),
	message: schema.object({ by: schema.number({ integer: true, minimum: 1 }) }),
	reply: schema.number({ integer: true, minimum: 0 }),
	initial: 0,
	receive(total, { by }) {
		const next = total + by;
		return { state: next, reply: next };
	},
});

console.log(Counter.receive(Counter.initial, { by: 3 }).reply);
```

```text output
3
```

The example calls the transition directly so you can check its meaning without a database. State, commands and replies
must be JSON values. Each has a 64 KiB UTF-8 ceiling. In an application,
[`@okikio/storage/actors/postgres`](../../storage/actors/postgres/README.md) stores the commands, state and replies.
The [workflow guide](../../../docs/workflows/20-actors.md) shows the full path from admission to recovery.

## Use the ticket

Authorize the scope and actor ID in your application before calling `open`. A handle performs no storage I/O until
`submit`, `status`, or `wait`. Choose a retry key for the logical command and keep it across timeouts. A successful
`submit` means the command is durable. Submit the same validated message with the same key to recover the ticket.
A different message under that key raises `key_conflict`.

Read with `status(ticket)`, or call `wait(ticket, { signal })` from an HTTP request with a deadline. Ending that wait
ends observation only. The store can still show `pending` while a worker is unavailable, `committed` with a typed reply,
or `blocked` if a transition failed. `missing` means the exact ticket has no matching record in the selected store.
An operator can skip a failed turn, which makes its receipt `skipped`. Compaction of a committed reply changes its
status to `expired` while its retry key remains reserved.

Run `step` in workers for a given scope and exact definition version. Each call claims at most one actor head. The
handler may run again if a lease expires. A current claim commits the replacement state and reply together. Keep network
calls, file writes, random values, and wall-clock reads outside the handler. Put any value the turn needs, such as a
timestamp chosen by the application, in the command. This interface is for short state transitions, with no lease renewal.

## Arm an ordered alarm

Return `alarm: { at, message }` with the new state and reply. The store arms one alarm for the actor. Use a Unix epoch
millisecond value supplied by the command or derived from it. The alarm message follows the same schema and passes
through the same `receive` function as an ordinary command. Return a new alarm to replace the armed one, `null` to
cancel it, or omit the field to leave it alone.

Once PostgreSQL appends a due alarm to the mailbox, it has a regular turn and a stable ticket. A later alarm change
affects only the armed slot. Save the ticket returned by `step` if you need to read the alarm's committed reply again.
[Ordered alarms in the workflow guide](../../../docs/workflows/20-actors.md#schedule-a-cart-reset) shows the exact order.

## Deliver consequences after commit

Declare an effect from `@okikio/capability/effect` and return `effects: [actors.effect(Effect, value)]` from
`receive`. An actor worker records the effect with the reply. A separate outbox relay calls the receiver with a
stable key, even after the first relay exits. Use the [effects and operations guide](../../../docs/workflows/21-actor-effects.md)
to set up the relay, start a workflow from it, or repair a blocked turn.

| Import | Use |
| --- | --- |
| `@okikio/workflow/actors` | Define behavior, open a typed handle, or run a turn. |
| `@okikio/workflow/actors/store` | Implement an adapter with the [store contract](./types.ts) and [shared wire validators](./store.ts). |

An adapter owns atomic admission, head selection, lease fencing and settlement. A plain queue can expose a later message
while the head is locked. Claim the actor head as a unit and test that an expired worker cannot settle it. Use the
[PostgreSQL recovery tests](../../../tests/workflows/actors.test.ts) as a reference for adapter verification.

[Follow a command from the work queue to its receipt](../../../docs/workflows/24-actor-work.md). The guide also shows scheduled work, SQLite and PostgreSQL selection, and how a workflow uses a ticket.

## Run several tenant queues

Use `@okikio/workflow/actors/placement` (or `@okikio/utils/workflow/actors/placement`) to pick queues by
tenant path and resolve a storage home before each turn. Give a busy tenant and a quiet tenant separate
paths so the quiet tenant can run even when the busy tenant keeps adding commands. Pass the admitted
ticket between workflow activities and let a worker run the queue independently. The ticket's scope
stays stable when a replacement worker or a new database home takes over.
