---
'npm/@okikio/env': patch
'npm/@okikio/result': patch
'npm/@okikio/scheduler': patch
'npm/@okikio/http': patch
'npm/@okikio/query': patch
'npm/@okikio/server': patch
'npm/@okikio/workflow': patch
'npm/@okikio/storage': patch
'npm/@okikio/worker': patch
'npm/@okikio/input': patch
'npm/@okikio/collection': patch
'npm/@okikio/schema': patch
'npm/@okikio/hash': patch
'npm/@okikio/utils': patch
---

Public names now say what they do, and type names follow one rule: a type inferred from a schema ends in `Type`, and
an interface for behavior or options uses the plain noun. There are no aliases. Change each call site as listed.

| Package | Before | After |
| --- | --- | --- |
| env | `env.env` | `env.ambient` |
| result | `result.getOr`, `result.getOrElse` | `result.unwrapOr`, `result.unwrapOrElse` |
| scheduler | `mapPooledOrdered`, `mapPooledUnordered`, `runBoundedQueue` | `mapOrdered`, `mapUnordered`, `each` |
| scheduler | `QueueRef` | `QueueReference` |
| http | `request.DefaultRequestParsingLimits` | `request.DefaultLimits` |
| http | `response.statusAny` | `response.anyStatus` |
| query | `expression.inspectExpression` | `expression.inspect` (the root keeps `inspectExpression`) |
| server | `http.compareRouteSpecificity` | `http.comparePaths` |
| server | `client.ClientResponseError` | `client.ProtocolError` |
| server | `CreateOptionsType` | `CreateOptions` |
| workflow | `ClientType`, `ActivityRefType`, `ControlOptions` | `Client`, `ActivityItemReference`, `ControlOptionsType` |
| storage | `StoreType` | `Store` |
| storage | `Inspection`, `InspectionOptions`, `InspectedRun`, `InspectedAttempts`, `InspectedWaits`, `InspectedProgress`, `InspectedHistory`, `InspectedQueue`, `InspectedHosts` | the same names with `Type` |
| worker | `SupervisorType`, `GenerationType`, `UnavailableError` | `Supervisor`, `Generation`, `RefusedError` |
| input | `WalkOptionsType`, `SelectOptionsType`, `AttemptOptionsType`, `MappingOptionsType`, `EditOptionsType` | the same names without `Type` |
| collection | `StringifyOptionsType` | `StringifyOptions` |
| schema | `RecursionOptionsType` | `RecursionOptions` |
| hash | `HasherType`, `SignerType` | `Hasher`, `Signer` |

`@okikio/utils` re-exports each package, so the same renames apply to its subpaths.

```ts
import * as result from '@okikio/result';
import { mapOrdered } from '@okikio/scheduler/concurrency';

const value = result.unwrapOr(result.fail('missing'), 'default');
for await (const length of mapOrdered({ items: ['a', 'bb'], map: async (text) => text.length, concurrency: 2 })) {
	console.log(value, length);
}
```
