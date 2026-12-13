---
'npm/@okikio/workflow': patch
'npm/@okikio/utils': patch
---

Use `controls: 'verify'` in `replay.check()` to check saved steps inside successful parallel and mapped branches.
The check rejects an opaque race, retry or unsuccessful control. The default still returns saved control results.
Local branches now finish their deferred work before returning or starting the next retry attempt.
