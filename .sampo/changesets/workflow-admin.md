---
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

New `@okikio/storage/workflow/postgres/admin` entry for a workflow UI. `routes({ inspector, store })` returns the
inspector views and the audited operator controls as a plain route list, each with a method, path, permission and input
schema. `handler(list, { authorize, actor })` serves the list as a Web Fetch handler, which Hono can mount with
`app.mount('/admin', handler)`. Read routes need `workflow.read` and control routes need `workflow.control`. The
application names the actor of each control, so a request body cannot choose it. The store type now declares `pause`
and `resume` as always present.
