# Aggregation

A download event can answer several questions: how many requests completed, how
many bytes moved, which browsers were used, and how long each request took.
Declare those calculations together, then evaluate them over the records the
application supplies. The definitions share the existing query fields, schemas,
filters and duration helpers.

`define()` describes a report. `evaluate()` owns one bounded scan. `accumulate()`
owns a local calculation that can merge compatible intermediate state. None of
these operations installs a timer, opens storage or changes an effect recipient.

## Calculate a report

This complete example uses the same browser schema for selection and grouping.
The source can be an array, a synchronous iterable or an asynchronous iterable.

```ts runnable=download-report.ts
import * as schema from '@okikio/schema';
import * as query from '@okikio/query';
import * as aggregation from '@okikio/capability/aggregation';

const Downloads = query.selection({
  fields: {
    browser: query.field(schema.string()),
    bytes: query.field(schema.number({ minimum: 0 })),
    success: query.field(schema.optional(schema.boolean())),
  },
  filters: { success: [query.eq, query.isMissing] },
});

const Transfer = aggregation.define({
  id: 'downloads.by-browser',
  selection: Downloads,
  filter: Downloads.condition('success', 'eq', true),
  groupBy: ['browser'],
  measures: {
    requests: aggregation.count(),
    bytes: aggregation.sum('bytes'),
  },
});

const result = await aggregation.evaluate(Transfer, [
  { browser: 'http', bytes: 10, success: true },
  { browser: 'http', bytes: 20, success: true },
  { bytes: 100, success: true },
  { browser: 'chromium', bytes: 500, success: false },
]);
console.log(result.groups[0]!.dimensions.browser);
console.log(result.groups[0]!.measures.requests.value);
console.log(result.groups[0]!.measures.bytes.value);
const unattributed = result.groups.find((group) =>
  group.kind === 'unattributed'
);
console.log(unattributed!.measures.bytes.value);
```

```text output
http
2
30
100
```

The two named requests contribute 30 bytes. The request without a browser still
contributes its 100 bytes to an unattributed group. The false `success` filter
excludes the final request as declared. Together, the included groups retain all
130 bytes from the three selected records.

The producer can continue to call `effect.emit()` or `meter.record()`. Its
configured recipient decides which accepted records to supply to this report.
An event-derived report passes the event values. A meter-derived report projects
readings through the meter's declared value contract before arithmetic. Those
choices keep storage, delivery and trusted customer identity with the application.

A reusable `attribute.define()` value contract can also supply a query field:
`query.field(Browser.value)`. `attribute.use(Browser, { required: true })` declares
how a meter uses it. Recording does not require a public preparation call.

## Read the result with its coverage

Every measure returns `value`, `received`, `included`, `incomplete` and `accuracy`.
A count can include a record whose duration is absent, while its average duration
records one incomplete contribution. The report-level `coverage.included` counts
that record once. `coverage.incomplete` also counts it because at least one
calculation lacks information. These two counters can overlap.

The group `kind` states how much attribution is available:

| Kind | Meaning |
| --- | --- |
| `'group'` | Every grouping field and any required window time is valid. `dimensions` contains the grouping values. |
| `'overflow'` | Attribution is valid, but the ordinary group limit is full. Quantities share a reserved group with empty dimensions. |
| `'unattributed'` | A grouping field or required window time is missing or invalid. Eligible quantities share a reserved group with empty dimensions. |

Reserved kinds sit outside `dimensions`, so values such as `"other"` or
`"unattributed"` remain ordinary user values. An unattributed group has `issues`,
with each entry containing `field`, `role`, `reason` and `records`. For the missing
browser above, it reports:

```json
{ "field": "browser", "role": "group", "reason": "missing", "records": 1 }
```

`role` is `'group'` or `'time'`. `reason: 'missing'` identifies an absent or
undefined value; `'invalid'` identifies a value that fails its field or time
contract, including an unmatched category. Counts combine repeated issues, so
diagnostics remain bounded by declared fields and reason codes. One observation
can have several issues. Their counts are not a count of unique observations.

`coverage.unattributed` counts selected source observations with incomplete
attribution once, even across overlapping windows. These observations also count
as `incomplete`, and count as `included` when at least one measure can use them.
Attribution alone does not make an eligible measure incomplete. The measure's own
counters describe its values. Raw observations remain with the caller or
recipient, which can retain them for later correction or another report.

A false filter increments `coverage.filtered`. An unknown filter increments
`coverage.unknown` and does not contribute. Missing values do not become false,
zero or null. An explicit null remains a value for a declared nullable field;
`frequency()` can count it, while arithmetic reports it as incomplete.

`accuracy: 'exact'` describes the calculation over included observations. It does
not assert that the source captured every event. Arithmetic using JavaScript
numbers reports `'floating-point'`. Integer and decimal arithmetic retain exact
values, and averages return a reduced fraction when division is not performed in
floating point.

| Calculation | Result and retained state |
| --- | --- |
| `count()` | Exact safe-integer record count; `count(field)` counts admitted present values, including a permitted null. |
| `sum(field)` | Number, bigint or explicitly declared decimal text; null when no values qualify. |
| `min(field)`, `max(field)` | Least or greatest compatible numeric value; null when empty. |
| `average(field)` | Sum and count retained until finalization. Exact inputs produce `{ numerator, denominator }`. |
| `weightedAverage(field, { weight })` | Weighted sum and total weight retained; zero total weight produces null. |
| `frequency(field)` | Typed categories and exact counts, independent of object property order. |
| `distinct(field)` | Exact number of retained typed categories. |
| `histogram(field, { boundaries })` | Upper-inclusive buckets plus one bucket above the last boundary. |
| `percentile(field, probability)` | Exact nearest-rank result over a bounded sample set; no implicit sampling. |
| `last(field)` | Value selected by explicit event time and stable ordering key. |

A report requires a field for each calculation except `count()`. A local
accumulator can omit it because `record()` supplies the value directly.

## Keep exact quantities through local merges

Two workers can accumulate weighted contributions locally. Merge their
intermediate state before calculating the result, so a small population does not
receive the same weight as a large one.

```ts runnable=weighted-report.ts
import * as aggregation from '@okikio/capability/aggregation';

const definition = aggregation.weightedAverage('connections', {
  weight: 'minutes',
});
const first = aggregation.accumulate(definition);
const second = aggregation.accumulate(definition);
first.record(10n, { weight: 50n });
second.record(100n, { weight: 10n });
first.merge(second);
const mean = first.result();
if (mean === null) throw new Error('No weighted observations.');
console.log(
  typeof mean === 'number' ? mean : `${mean.numerator}/${mean.denominator}`,
);
```

```text output
25/1
```

`merge()` leaves the source unchanged. Invalid values, incompatible numeric kinds
and exhausted budgets leave a local accumulator unchanged. `snapshot()` returns
copied intermediate state for inspection. It is local calculation data, not a
durable delivery receipt or a deduplication record.

For exact decimal text, use `sum('cost', { format: 'decimal', scale: 4 })`.
`scale` bounds input fractional digits and defaults to 38; it never rounds them.
A value that exceeds the declared scale is incomplete in a report and rejects
when passed directly to a local accumulator. Integer magnitude is bounded to
4096 decimal characters. Mixed number and bigint populations reject instead of
converting an exact value through a number.

## Bound grouping and retained values

`maximumGroups` limits ordinary groups across the whole report, including all
windows. It defaults to 1024. When it fills, each window has one reserved group
with `kind: 'overflow'` and empty dimensions. Its calculations retain the excess
quantities. A real attribute value such as `"other"` remains an ordinary value.

Ordinary groups are admitted in input order. Reordering the source can change
which groups remain named; it does not change the combined quantity when all
values qualify. Within each window, results list ordinary groups, then overflow,
then unattributed quantities. The group for unavailable window time comes last.
A report's overflow grouping does not supply billing attribution or tenant
isolation. Supply a source with the intended ownership scope.

Each window can also have one unattributed group. A windowed report can have one
additional unattributed group for unavailable time. These groups do not consume
`maximumGroups`; the group without a time interval does not consume
`maximumWindows`. All group kinds share the retained-value budget.

The other default limits are 1024 real windows, 1,000,000 input records and 100,000
retained category entries, percentile samples and histogram buckets across the
report. Each distinct/frequency/percentile descriptor also defaults to 4096
retained values. Exceeding those limits rejects the evaluation without returning
a partial report. Reducers retain arithmetic state rather than every source row.

`evaluate()` snapshots referenced fields before asynchronous validation and applies
the selection's structured-value bounds to those values. Accessors, inherited
fields, cycles and unsupported objects do not become calculation inputs. Ordinary
getters are not invoked. Unreferenced fields do not prevent another calculation
from counting the observation.

## Use elapsed event time

Provide a millisecond field through `time` when a report declares a window:

```ts
const Hourly = aggregation.define({
  id: 'requests.hourly',
  selection: Requests,
  time: 'occurredAt',
  window: aggregation.fixed(hr(1)),
  measures: { requests: aggregation.count() },
});
```

Here `Requests` must declare `occurredAt`, and `hr` comes from the existing
`@okikio/duration` package. Windows include their start and exclude their end.
`sliding({ duration: hr(1), step: min(15) })` assigns each event to overlapping
windows. Report coverage still counts the source observation once. Adding counts
from overlapping windows would count the same observations repeatedly.

When time is valid but a grouping field is unavailable, eligible calculations
enter the unattributed group in every matching window. Missing or invalid time
uses the one unattributed group without `period`. It preserves eligible values
without inventing an event time or assigning them to any known interval.
Window boundaries that exceed exact integer milliseconds still reject the report.

These are elapsed durations: `days(1)` is 24 hours. Calendar days, session gaps,
cumulative-counter resets, funnels and retention require their own execution
semantics and are not inferred by this evaluator. A report describes only the
records supplied; a window interval does not claim that collection has closed.

For `last()`, also supply `key`. Equal timestamps use the string key in code-unit
order. Reusing the same selected timestamp/key with conflicting values rejects.
In an unwindowed report, unavailable ordering fields make `last()` incomplete;
other eligible measures keep their ordinary grouping.
The evaluator does not deduplicate repeated observations. Applications that need
replay-safe accounting must admit unique accepted occurrences before evaluation.

Pass `{ signal: ctx.signal }` when the caller's Context owns cancellation. The
signal is checked before iteration and after asynchronous schema validation.
Failure or cancellation closes the input iterator. A validator that is already
pending retains its own cancellation contract.

### Report by local calendar time

Use `aggregation.calendar('day', 'America/New_York')` when the report counts work by the customer's local date.
Calendar weeks start on Monday. Each interval includes its start and excludes its end. A local day can contain 23
or 25 elapsed hours at a daylight-saving change. For uniform 24-hour intervals, use a fixed elapsed window.
The time zone is required, so the host's local setting cannot silently shift a report. Calendar arithmetic uses Duration's local Temporal provider. Applications can install Duration's global
polyfill explicitly for dependencies that read global Temporal. Missing or invalid event times retain their contributions in the unattributed group.

### Report on ordered events

Use `sessions()` to group one subject's activity by idle gaps, `funnel()` to count how many subjects completed
each step in order, `retention()` to measure who returned in later periods, and `transitions()` to count
adjacent state changes. Each function takes an iterable of `{ subject, at, name }` events. `at` is the observed
time in epoch milliseconds. Sort order is local to each subject. For equal timestamps, supply the events in
their authoritative order, such as the order of saved workflow history.

```ts runnable=order-funnel.ts
import { funnel } from '@okikio/capability/aggregation';

const report = funnel([
  { subject: 'order-1', at: 0, name: 'accepted' },
  { subject: 'order-1', at: 1000, name: 'reserved' },
  { subject: 'order-2', at: 1000, name: 'accepted' },
], { steps: ['accepted', 'reserved'], within: { seconds: 5 } });
console.log(report.steps.map((step) => step.subjects).join(', '));
```

```text output
2, 1
```

A retention period of one day starts 24 elapsed hours after the first entry event. Pass `through` from the
source's verified observation range so only fully observed periods enter the denominator. Duplicate return
events count once per subject and period. Provide one authorized population and deduplicate deliveries before
calculating a report. These functions retain the events they read, up to `maximumRecords` (100,000 by default).
An incomplete subject, timestamp or event name increments `coverage.unattributed` because the event cannot be
ordered or assigned reliably.
