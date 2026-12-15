---
'npm/@okikio/http': patch
---

Build native Fetch responses with `response.body`, `response.json` and `response.withBody`. A replacement body inherits the upstream status and drops the inherited Content-Length.
