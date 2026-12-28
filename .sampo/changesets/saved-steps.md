---
npm/@okikio/workflow: minor
npm/@okikio/storage: minor
---

Read PostgreSQL workflow history once per activation. Validate saved positions before publishing new activities and awaited children together with their wait. Other stores can opt in through `readSteps` and `publish`.
