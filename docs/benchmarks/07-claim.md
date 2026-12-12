# PostgreSQL workflow claims

Several hosts call `take()` at the same time until the prepared jobs run out. This experiment measures how many
claims per second they reach together and how long one `take()` call waits. It compares checkouts in one run, so a
change to claim locking can show its effect.

## Run

Select a disposable PostgreSQL database (version 17 or later) through `UTILS_TEST_DATABASE_URL`, then run:

```sh
# Compare a parent checkout with this one. Install the parent's frozen dependencies first.
mise run bench:claim -- .tmp/artifacts/claim-1 \
  --source-root . --label candidate \
  --source-root /absolute/path/to/parent --label parent \
  --jobs 400 --hosts 1,8 --topology flat,shared,split --samples 3
```

Use a new output directory each time; the command refuses to overwrite one. `--help` lists the controls.

After timing, the runner waits for every host to stop and checks that no rows remain for this sample.
A failed deletion rolls back the cleanup and fails the sample. Inspect `errors` in the sample JSON for
`namespace-cleanup` or `pool-close` alongside any claim error. Keep the report and use a fresh disposable
database for the next comparison.

## What is timed

Admission, migration and host registration happen before the clock starts. The timed part is every host calling
`take()` in a loop until it gets nothing. Each claimed job is checked to be unique, and the count of claimed rows must
equal the job count. Topologies:

| Topology | Hosts are placed | What it shows |
| --- | --- | --- |
| `flat` | With no compute node | The host-only path |
| `shared` | All under one node that declares a capacity | Claims that must wait for each other |
| `split` | Each under its own node with a capacity | Claims that need not wait for each other |

The node capacity equals the job count, so it never refuses a claim. It only makes the claim lock its free units.

## Output

The directory keeps one raw JSON report and one stderr file per sample, `report.json` with all samples, and
`report.md`, a table with the median of the samples for each row. There is no timing gate. A sample fails only if its
claims are wrong.
