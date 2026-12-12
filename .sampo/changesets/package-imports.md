---
'npm/@okikio/query': patch
'npm/@okikio/sql': patch
'npm/@okikio/workflow': patch
'npm/@okikio/server': patch
'npm/@okikio/utils': patch
---

Install the runtime dependencies of Server and Workflow directly. Query uses the SQL dialect for quoted identifiers and numbered parameters. PostgreSQL names over 63 bytes and malformed Unicode now fail before execution.
