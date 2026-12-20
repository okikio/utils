# Reserve stock and keep packing after a subprocess stops

An order requests three items. The stock actor starts with ten, saves the reservation in PostgreSQL, and returns
the new balance. The workflow uses that balance and asks a separate process for a packing plan. The process
assigns the calculation to one of its threads. The example kills the first process while it holds a thread for
the calculation, then repeats the packing request in a replacement. The order still reserves three items and
needs two boxes.

## Run it locally

Follow the [repository setup](../../README.md#work-on-the-repository) and use a disposable PostgreSQL database.
The example creates actor tables and leaves a fresh actor record in that database on each run. Use a local
Node host that supports Worker Threads and `SIGKILL`. From the repository root:

```sh
UTILS_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/utils_demo \
  mise exec -- node examples/process-thread-pool/main.ts
```

```text
first: 7 in stock, 2 boxes
replay: 7 in stock, 2 boxes
Actor submissions: 1; planning activity runs: 1
```

The local checks need no database. They wait until the child confirms it holds the requested threads before
changing capacity or killing the child.

```sh
mise exec -- node examples/process-thread-pool/check.node.ts
```

## Follow the order

```mermaid
sequenceDiagram
    participant W as Workflow
    participant A as Stock actor
    participant DB as PostgreSQL
    participant P as Packing subprocess
    participant T as Thread
    W->>A: Submit reservation with order ID
    A->>DB: Save command and return ticket
    W->>A: Read the saved outcome using the ticket
    A->>DB: Commit 7 items left
    A-->>W: 7 items left
    W->>P: Ask for a plan for 3 items
    Note over P: First process exits while holding a thread
    W->>P: Open replacement and ask again
    P->>T: Calculate boxes
    T-->>P: 2 boxes
    P-->>W: 2 boxes
```

The actor owns stock and the command key. The workflow owns the order of the steps and their saved results.
The subprocess owns only its pool. It receives a quantity and starts with an empty environment so the database
URL stays with the parent. Repeating the packing calculation is safe because it only returns a value. A step
that charges a card or prints a real label needs its own stable request key and a receiver that can recognize
duplicates.

The demo drives one actor turn explicitly and keeps workflow history in memory. Replay shows that completed
activities are reused within the same orchestrator. To recover after losing that orchestrator, use durable
workflow history and run actor workers independently. This example proves process replacement while the
orchestrator stays up. It uses the local Node adapter and a single database.

## Change capacity or shut down

The process starts with a limit of one. Raising the limit allows new work immediately and starts threads on
demand, up to four. Lowering it briefly pauses admission, lets accepted plans finish, and joins excess thread
exits before acknowledging the resize. During drain, the process rejects new plans with `busy`, finishes accepted
plans, and closes every thread. The caller then closes the channel and joins process exit. The prototype returns
`busy` directly and has no internal work queue. A real caller can apply backoff or let its scheduler retry.

Start in [main.ts](main.ts) for the order and [client.ts](client.ts) for the process owner. [host.ts](host.ts)
admits work and manages leases. [thread.ts](thread.ts) contains only the calculation. The hold and release messages
in [protocol.ts](protocol.ts) let the example and checks reproduce races at a known point.
