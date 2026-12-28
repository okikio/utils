---
name: compile-postgres-queries
description: Bind filters as PostgreSQL parameters with @okikio/sql. Declare the table with the database column types.
---

# Compile a parameterized PostgreSQL query

Declare the table with the database column types. Build the projection and predicates from those
columns, then inspect toQuery before choosing a driver adapter.

[Package guide](../use-utils-sql/SKILL.md) · [Public imports](../use-utils-sql/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/sql`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/sql
deno check main.ts
deno run main.ts
```

## Bind filters as PostgreSQL parameters

```ts runnable
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';

const notes = sql.schema('app').table('notes', {
  id: sql.column(types.uuid),
  title: sql.column(types.text()),
  state: sql.column(types.text(['open', 'done'])),
});
const open = sql.select({ title: notes.c.title }).from(notes).where(
  notes.c.state.eq('open'),
).limit(10);
const query = sql.toQuery(open);
console.log(query.text);
console.log(JSON.stringify(query.values));
```

Expected output

```text output
select ("app"."notes"."title")::text as "title" from "app"."notes" where "app"."notes"."state" = $1::text limit $2::bigint
["open",10]
```

## Integrate and deploy

Define the schema and table in `tables.ts`. Export a query builder from `notes.ts`. In `database.ts`,
call `sql.toQuery` and pass the SQL text and parameter values separately to your PostgreSQL driver.

Apply the matching migration before enabling the reader. Run the query with a value containing a quote
against a disposable database. Confirm it remains a parameter. Compiling this example opens no
connection.

## Check the behavior

Confirm the state and limit appear in the values array in placeholder order. Compiling a statement
does not open a connection. Run it with a client owned by the application.
