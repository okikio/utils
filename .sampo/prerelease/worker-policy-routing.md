---
'npm/@okikio/workflow': minor
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

PostgreSQL workers now leave work queued for a worker that accepts its original policy. Drain workers and migrate
to schema revision 7 before restarting them. Keep the original policy available until its runs and cleanup finish.

Workers also avoid exceeding the JavaScript argument limit when one scope contains many sibling queues.
