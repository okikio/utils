# Finish a saved order after losing its processes

An order reserves three items from stock, then asks a packing worker how many boxes it needs. PostgreSQL keeps
the accepted order, Workflow history, activity attempts, and Actor state. The recovery drills stop the processes
that execute each step and check what a replacement can retrieve. Every successful scenario must finish the
original order with **7 items in stock, 2 boxes, and one committed reserve command**.

## Run the drills

Use the [checkout setup](../../README.md#work-on-the-repository), Node with Worker Threads and `SIGKILL`, and
local PostgreSQL 18 binaries. From the repository root:

```sh
PACKING_POSTGRES_BIN="$(pg_config --bindir)" \
  mise exec -- node examples/process-thread-pool/database-drill.ts
```

The executable initializes a fresh cluster on a local port. It stops the server, restarts it on the same data
directory, then takes a backup and restores it into a second database in that cluster. It removes the temporary
cluster when it finishes. It never uses `DATABASE_URL` or an existing cluster for these destructive drills.
Check the final output of each scenario for `remaining: 7, boxes: 2`. Each JSON event carries an elapsed time in
milliseconds. Admission time starts before the roles boot. Recovery measurements start at the corresponding
fault or stop request. Use these values to diagnose a run. The drill does a single local order per scenario.

To run just the process and thread swaps against an existing **disposable** PostgreSQL database, set
`UTILS_TEST_DATABASE_URL` explicitly and run `mise exec -- node examples/process-thread-pool/drill.ts`.
This path creates the two utility schemas and isolated order records. It leaves the server running.

The capacity checks run without a database:

```sh
mise exec -- node examples/process-thread-pool/check.node.ts
```

## What recovers and why

```mermaid
sequenceDiagram
    participant O as Workflow orchestrator
    participant D as PostgreSQL
    participant A as Actor runner
    participant W as Activity worker
    participant T as Packing thread
    O->>D: Save reserve step
    W->>D: Submit reserve command with order key
    A->>D: Commit the stock balance and command reply
    Note over A,W: Either process can disappear here
    W->>D: Retry with the same key and read the original reply
    W->>T: Calculate boxes
    Note over O: Orchestrator stops
    W->>D: Save completed packing step
    O->>D: Replacement reads both saved results
```

| Failure injected                                                          | What the drill checks                                                                                                                                                                                                           |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Actor runner dies after claiming and before committing                    | The command is still pending with no reply. A replacement commits it after the old claim expires.                                                                                                                               |
| Actor runner and Activity worker die after stock commits                  | The next Activity attempt reads sequence 1 using the original key. The saved balance stays at seven.                                                                                                                            |
| Orchestrator dies before saving its first instruction                     | A replacement claims the same run and reaches the Actor. The interrupted activation saved no instruction.                                                                                                                       |
| Orchestrator dies while the Activity worker owns a thread                 | The Activity worker writes the packing result while the orchestrator is down. A new orchestrator finishes the original run from PostgreSQL.                                                                                     |
| Thread exits, pool process is killed, and Activity workers move           | A new thread computes inside the same surviving worker. Later attempts reclaim the same saved step on a pool-owned thread and then on a process's main thread. A full role restart reuses the engine and process configuration. |
| Database stops immediately while packing is in flight                     | SQL fails during the outage. PostgreSQL starts on the same files and new roles recover the order.                                                                                                                               |
| Actor table disappears, schema revision is too new, or upgrade DDL throws | The migrators reject those states. The drill puts the missing table or compatible revision back and removes the injected DDL failure before rerunning migration.                                                                |
| An Actor row contains the wrong state shape                               | The next command blocks. Restoring a consistent backup of both stores recovers the original completed order and its one reservation.                                                                                            |

The database owns the reservation and the results of completed Workflow steps. A worker owns only its current
attempt and its compute resources. A replacement creates a new attempt from the saved input. The database
assigns the next attempt after the previous claim expires. A live thread's stack and memory stay in their process.
Packing can repeat because it has no external side effects. A real label printer or payment receiver needs a
request key and a way to recognize a repeated request.

The drill uses 800 ms work claims. Worker registrations last 15 seconds, so maintenance may have to wait longer
than an order recovery. Actual failover time also depends on process startup, database recovery, polling and
network latency. The backup test restores a pre-damage snapshot and any writes after that snapshot require
reconciliation.

## Place the roles on different hosts

All roles can connect to one PostgreSQL primary. On every host, use the same checkout, database URL,
`PACKING_NAMESPACE`, and engine configuration. Use a disposable database with private access and TLS on a
networked host. Run `role.ts prepare` once. Start each of the following in a separate terminal, container, or
machine:

| Command after `mise exec -- node examples/process-thread-pool/` | What it starts                                                                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `role.ts actor`                                                 | Claims Actor commands and commits stock.                                                                                                                |
| `role.ts orchestrator`                                          | Advances the saved Workflow and reads completed activities.                                                                                             |
| `role.ts worker pool`                                           | Claims activities. Its packing subprocess owns the threads. Use `thread` for a thread in the worker process or `process` for that worker's main thread. |
| `main.ts submit`                                                | Returns the saved order ID.                                                                                                                             |
| `main.ts wait`                                                  | Returns the result for that order once it finishes. The stable order key also works after a lost response to submit.                                    |

To force compute to move, stop the worker on host A and start one on host B connected to the same database.
For a controlled stop, start host A with `role.ts worker pool packing-computed` and wait for the
`packing-computed` event before killing it. This extra argument holds the attempt before it saves a result.
Send `SIGUSR2` if you want that attempt to continue instead. Keep the engine and definition versions. Compare the order ID and database state, and measure from host A's
last confirmed event to the first completed attempt on B. An affinity rule that pins a job to one specific
host would require a separate placement decision. This example uses engine eligibility and gives each process
a distinct worker registration. Provisioning, regional primary promotion, stale routes and physical page
corruption are outside the local drill.

## Example measurements

One run on the local development machine with Node 26.13.1 and PostgreSQL 18.3 produced these observations.
Times include process startup, claim recovery, and polling where applicable.

| Observation                                                                                                                                  | Elapsed |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------: |
| Orchestrator loss with a surviving packing thread to completed order                                                                         |  429 ms |
| Actor runner loss after claim to stock commit by a replacement                                                                               |  811 ms |
| Kill the Linux VM container with its packing subprocess and finish on a macOS main thread                                                    |  1.05 s |
| Immediate PostgreSQL stop to completed order after restarting the database and roles                                                         |  1.29 s |
| Synchronous standby promotion, measured by the [separate workflow failover test](../../tests/workflows/postgres/failover.containers.test.ts) |  3.23 s |
| Invalid Actor state to verified restore of the original order from a prepared backup                                                         |  182 ms |

The VM test used two operating systems sharing one PostgreSQL server over TCP. The machine did not change
regions or move the database. The standby test exercises database promotion separately.

## Change capacity or drain a pool

The pool starts with a concurrency limit of one. Raising it starts threads on demand, up to four. Lowering it
pauses new plans, lets accepted plans finish, and joins excess thread exits. During drain, new plans receive
`busy`, accepted plans finish, and every thread closes. The caller then closes the channel and joins process exit.

Start in [drill.ts](drill.ts) for the failure order and database assertions, [role.ts](role.ts) for each role,
and [host.ts](host.ts) for the subprocess that manages the pool.
See [database relocation and pluggable storage](relocation.md) for the partition and stale-route runs.
