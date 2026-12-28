# Show progress without losing the order of stages

A crawl fetches pages over HTTP, renders a few in a browser, then fetches again. A person watching wants "120 of 400
pages". Someone who debugs a slow run later wants to see that the browser stage took 80% of the time, and when it ran.
A single "latest progress" row cannot keep that order. A full trace is too large to show on a dashboard.

`@okikio/telemetry/progress` sends both from one source:

```text
 activity code ── stage(ctx, 'browser') ── span "progress.stage" ──┬─► trace sink: every stage, in order
               └─ report(ctx, { done, total }) ─ "progress.report" ┘
                                                                  └─► latest(): newest snapshot per run and job
```

| Function | What it does |
| --- | --- |
| `report(ctx, { done, total, stage, detail, key })` | Sends one `progress.report` event. It never throws on a full sink |
| `stage(ctx, name, attributes)` | Opens a `progress.stage` span. `end()` or `await using` closes it, and a `progress.stage.ended` event gives its total and exclusive time |
| `latest({ write, bytesPerRun })` | A reporter that keeps only the newest snapshot per run and job, under a byte budget per run |

## Count each millisecond once

Stages nest. When `browser` runs inside `http`, the `http` stage's `exclusive_ms` is its total time minus the time of
`browser`. Add the exclusive times of all stages to get the run time, with nothing counted twice.

## Keep the store small

`latest()` writes the newest snapshot of a key. While one write is in flight, newer snapshots replace each other, and
only the newest is written next. When a snapshot does not fit in the run's byte budget, the sink drops its `detail`
first, then the whole snapshot, and counts it in `dropped`. A write that rejects is counted in `failed`; the next
snapshot of the key is written as usual. Call `forget(run)` when a run ends.

```ts
import * as instrument from '@okikio/telemetry/instrument';
import * as telemetry from '@okikio/telemetry';
import * as progress from '@okikio/telemetry/progress';

const snapshots = progress.latest({
  bytesPerRun: 16_384,
  write: (key, snapshot) => store.save(key, snapshot),
});
const trace = telemetry.memory();
const ctx = {
  id: 'crawl-1',
  instrument: instrument.create({
    reporter: telemetry.fanout(trace, snapshots),
  }),
};

await using _stage = progress.stage(ctx, 'http');
progress.report(ctx, { done: 120, total: 400, stage: 'http' });
```

## Keep billing out of progress

Progress is telemetry. A full sink may drop a report or a span, and that is allowed. Usage that you bill for goes to
[meters](../capability/effect/meter.md), which an effect owner must accept and never drops.

## Workflow progress

A durable worker sends each progress effect of an activity through `report()`, so the trace keeps every report with its
run and job. A `latest()` sink per attempt then saves only the newest value of each effect to the workflow store, and
it finishes saving before the attempt's result. A rejected progress write is counted and does not fail the activity.
