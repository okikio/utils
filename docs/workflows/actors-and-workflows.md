# Use a Durable Actor from a Workflow

An order needs two units from a stockroom. Several orders may compete for those units. Once stock is held, the
order needs payment and shipping, each with its own retry and recovery rules.

Use a **Durable Actor** to decide what can change on a shared resource. The inventory actor stores available
stock and reservations for that stockroom. Its work queue orders requests that change the same stock. Its
saved state stays at the actor’s storage home when a different worker takes over.

Use a **Workflow** to finish one operation that spans several steps. The order workflow stores which steps
completed and their results. It chooses which activity to run next, on an eligible engine, after a retry,
timer, or user decision. Several order runs can all ask the same inventory actor to reserve stock.

| Question                                                            | Where to look                                                                          |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| How many units are available right now?                             | Inventory actor state.                                                                 |
| Did this order's reservation command already commit?                | The saved actor reply for its command ticket.                                          |
| Did this order complete payment or schedule shipment?               | The order's Workflow history and the corresponding service's recorded action.          |
| Which process or thread should run payment or a CPU-heavy activity? | The Activity's engine requirements, eligible executor registration and provider setup. |

## Follow order 712

```mermaid
sequenceDiagram
    participant Order as Order Workflow
    participant Activity as Reserve stock Activity
    participant Store as Inventory store
    participant Worker as Actor worker
    participant Payment as Payment Activity
    Order->>Activity: Reserve two units for order 712
    Activity->>Store: Save command with key order-712:reserve
    Store-->>Activity: Return original or newly accepted ticket
    Activity-->>Order: Save ticket in Workflow history
    Worker->>Store: Take the next command for the inventory actor
    Worker->>Store: Commit stock change and saved reply
    Order->>Store: Read the ticket through a short Activity
    Store-->>Order: Reservation held
    Order->>Payment: Charge for order 712
    Order->>Store: Confirm or release through another actor command
```

1. **Save the command.** A Workflow step runs a reserve Activity. This Activity calls `actor.submit()` with a
   key derived from the order and the intended reservation. The actor store returns a ticket once it has
   accepted the command. That ticket says the command is saved. Its reply can still be pending.
2. **Save the ticket with the order.** The reserve Activity returns the ticket. Workflow history saves it as
   that step's result. If the Activity loses the response before history saves the ticket, a retry submits the
   same input and key. The store returns the original ticket for that actor and input. An attempt ID would
   change on retry, so keep the operation key stable across those attempts.
3. **Let the actor worker run separately.** An actor worker takes the current command for the stockroom,
   calculates the stock change and reply, then saves them together. A worker can stop when there is no work
   for it to take. When another worker starts, it reads the saved queue and state. The application needs a
   queue poller or a wake-up mechanism that notices new commands and scheduled work. That mechanism is what
   arranges a worker start after the command is saved. A fresh process or thread per actor is unnecessary. The
   current actor design supports multiple actors using the same workers and store, with commands for each
   actor ordered by its queue.
4. **Use the saved reply to decide what happens next.** A short Activity reads `actor.status(ticket)`. If the
   reservation is pending, park the Workflow using a saved timer or a supported durable signal, then check the
   ticket again. A completion signal can wake the Workflow early. The stored reply still decides the outcome.
   Register the wake-up and check the stored status so a completion that arrives just before the wait does not
   strand the order. Recheck occasionally if the signal can be lost.
5. **Run the remaining steps on their engines.** After a successful reserve, charge the order using a stable
   payment operation ID. If payment succeeds, send a confirm command with its own stable key. If payment fails
   definitively or the order expires, send a release command with another stable key. The actor verifies that
   the reservation is still held before changing it. A payment response that disappears needs lookup or a
   repeat-safe operation. Releasing stock does not resolve the payment outcome.

The order example on the actor-routing draft uses the proposed SQLite adapter and runs the actor and Workflow
in one process. The first run reserves two of ten units and returns 8. Replay returns 8 again with one
submission. Use the [PostgreSQL cart example](20-actors.md#submit-a-command-and-read-its-result) to try the
ticket and saved reply with the current API.
[Order example from the actor-routing draft](https://github.com/okikio/utils/blob/95f3aa1c51876635140a7288490c80bb68dcb74d/skills/build-okikio-actors/references/workflow.md)

## How each one recovers

| Failure                                                                 | What is still saved                       | What happens next                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reserve Activity stops after submitting but before returning its ticket | Actor command and original ticket         | Retry the reserve Activity with the same key and input.                                                                                                                                                                           |
| Actor worker disappears before saving the turn                          | Command and previous actor state          | A replacement can take the command after the old claim expires. The previous attempt cannot overwrite the replacement's result.                                                                                                   |
| Actor worker disappears after saving the turn                           | Updated inventory and saved reply         | Read the reply with the original ticket. The stock change is already accounted for.                                                                                                                                               |
| Workflow host disappears after saving the ticket                        | Order history and ticket                  | Advance the Workflow again and read the same actor reply.                                                                                                                                                                         |
| Caller stops waiting for the order                                      | Saved order and actor command             | The caller can reconnect and read status. A business decision to cancel needs its own saved cancellation or release.                                                                                                              |
| Actor reply expires before the Workflow reads it                        | Whatever the actor retention policy keeps | Use the declared recovery path. Set receipt retention for at least the planned wait and retry window, or save a separate reservation record the order can read. Never use a new reservation key simply because the reply expired. |

A short webhook response can include the order ID as soon as the order is accepted. The UI can show an order
status from the Workflow and a reservation status from the actor. Neither needs to stay connected to the
process that first accepted the request.

## Let the actor start work when it owns the decision

The direction can be reversed. For example, the inventory actor receives a shipment update and can decide that
a supplier reconciliation is due. It saves its updated state and a request to start reconciliation in the same
database transaction, using the existing actor outbox where supported. A relay then submits a Workflow with a
stable run key derived from the actor event. That Workflow does the slow work and can send a new command with
the result.

A relay can stop after the Workflow accepted the start but before recording delivery. Retrying with the same
run key must find the already accepted run. Likewise, a repeated final command must find the same actor reply.
Use distinct IDs for the start and completion, so both stores can recognize what was repeated. The
[PostgreSQL handoff test](../../tests/workflows/actors-effects.postgres.test.ts) demonstrates this
arrangement. The handler loses its first acknowledgement after the Workflow is accepted, retries with the same
key, and observes one saved run. The application supplies the effect handler and starts the relay.

## Choose the simple form first

Use a Workflow alone when the operation owns its own state and just needs repeatable steps. Use an Actor alone
when it needs only short ordered commands and saved replies. Use both when several operations share one piece
of state and each operation has its own long-running work. Keep network calls and long waits in activities or
saved Workflow steps. Keep actor turns short so one slow task cannot block the actor's other commands.

[Durable Actor API](20-actors.md) · [Actor effects and the outbox](21-actor-effects.md) ·
[Activity placement and capacity](17-placement.md)
