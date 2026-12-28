---
name: use-utils-sql
description: Build typed SQL queries and migrations for your PostgreSQL client. Use when integrating or debugging @okikio/sql in TypeScript.
---

# @okikio/sql

Describe the table once and build statements from its columns. Compile at the driver boundary. Keep the SQL text separate from parameter values even while debugging.

Install with `npm install @okikio/sql`
or `deno add jsr:@okikio/sql`.

## Prepare a list of open notes

Execute the statement with `sql.rows(db, statement)`. Use `toQuery` if you need the text and
bound values for a driver. Import `json`, `types` or `trigger` directly from
`@okikio/sql/postgres` when using those modules.

```ts
import * as sql from '@okikio/sql/postgres';

const statement = sql.select({ title: notes.c.title }).from(notes).where(
  notes.c.state.eq('open'),
);
const { text, values } = sql.toQuery(statement);
```

## Run the example

- [Compile a parameterized PostgreSQL query](../compile-postgres-queries/SKILL.md)

## Look up an API

[Statements and compilation](references/postgres/compile.md) · [Tables and constraints](references/postgres/tables.md) · [All imports](references/imports.md)
