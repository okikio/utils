---
'npm/@okikio/workflow': minor
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

Add typed durable actors with a PostgreSQL store. Submit ordered commands by actor address, run short synchronous
turns, and recover committed replies by ticket after a worker is replaced. The store commits each reply with the new
state and rejects expired or replaced claims.

Actor turns can also arm, replace or cancel a one-shot alarm. PostgreSQL gives due alarms durable mailbox positions
ahead of new commands and preserves those positions across worker replacement.

Actor turns can stage typed effects in the transactional outbox. PostgreSQL operators can compact finished receipts
without re-admitting old commands, and retry or skip an exact blocked head with a durable audit record.
