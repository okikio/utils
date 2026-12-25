---
npm/@okikio/storage: patch
---

Stop a claim from reading every run of a namespace for each job. When a namespace was newer than PostgreSQL's last `ANALYZE`, a tenant with many ready jobs could reach the statement timeout.
