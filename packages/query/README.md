# `@okikio/query`

Declare which collection fields a caller may search, sort, or select, then validate a request before applying it to a
data source. The same definition accepts URL parameters and typed programmatic input. It produces checked query data;
your application or provider adapter performs the search.

## Install

Use native JSR imports in Deno or use the JSR CLI in an npm-compatible project. If you install from npm directly,
configure the [JSR compatibility registry](https://github.com/okikio/utils/blob/main/docs/maintenance/02-packaging.md#npm-registry-setup)
for packages that depend on other JSR libraries.

```sh
deno add jsr:@okikio/query    # Deno
npx jsr add @okikio/query     # JSR in an npm-compatible project
npm install @okikio/query     # npm registry
```

Import the package as `@okikio/query` after installing it. Select an adapter that your runtime provides when an
example uses host-specific APIs. [Run an example in your own project](https://github.com/okikio/utils/blob/main/docs/05-runtime.md#run-a-portable-example-in-your-own-project).

A **field** is one named property, such as `name`. A **filter** keeps matching
records, a **sort** orders them, and a **page** limits how many are returned.
Field selection chooses which properties the caller wants to receive. These are
requests within an application-approved vocabulary. They do not grant access to
private records. Apply trusted account or tenant restrictions in the provider too.

The flow below separates checking a request from finding records. Follow the valid branch to the provider;
the invalid branch ends before any search. Authentication and trusted account restrictions are application work.

```mermaid
flowchart TD
    URL["Caller URL: name=Ada, limit=2"] --> Parse["Search.parse: check allowed fields, values and limits"]
    Definition["Application's Search definition"] --> Parse
    Parse -->|invalid| Reject["QueryValidationError: no search"]
    Parse -->|valid| Checked["Checked filter and page data"]
    Checked --> Provider["Application provider applies conditions"]
    Access["Trusted account restrictions"] --> Provider
    Provider --> Rows["Matching records, limited to this page"]
```

The arrow into the provider matters: parsing a URL does not search storage or
protect a tenant by itself. The example below implements only its declared name
filter and page on a small array, so you can see each step without a database.

Start with `query.define()` and its returned `parse()` method. The focused definition, operator, URL and pagination
subpaths let you reuse a single part independently; they are not extra setup steps. Add the PostgreSQL compiler when
SQL should implement the allowed operations. Add signed cursors only when clients need continuation tokens that must
resist changes: a signature checks the token, while the application still checks who may read the resulting rows.

## Select records without a page

For a filter without paging, create the selection once and evaluate it against each row. Test a
missing field and an explicit `false` separately. A truthiness check would accidentally combine
the two.

A calculation over observations needs every matching record. Use `query.selection()` when the caller needs filters
without sorting, projection or pagination. It reuses the same fields, schemas, operators and Boolean builders as
`query.define()`.

A field can be absent, explicitly null, false or zero. `exists` checks own-property presence, including null and
undefined. `isMissing` checks absence. The ordinary value operators still use the field's schema. A missing or invalid
comparison produces `'unknown'`; only `true` includes a record.

```ts runnable
import * as query from '@okikio/query';
import * as schema from '@okikio/schema';

const Requests = query.selection({
  fields: { success: query.field(schema.boolean()) },
  filters: { success: [query.eq, query.exists, query.isMissing] },
});

const pending = await Requests.create({
  filter: Requests.condition('success', 'isMissing'),
});
console.log(await query.evaluate(Requests, pending, {}));
console.log(await Requests.evaluate(pending, { success: false }));

const unsuccessful = await Requests.create({
  filter: query.not(Requests.condition('success', 'eq', true)),
});
console.log(await Requests.evaluate(unsuccessful, {}));
```

```text output
true
false
unknown
```

A selection owns its checked values. Use its `create()` or `parse()` before evaluation, and use `encode()` to save a
typed URL. Evaluation reads one record; the application owns iteration, storage, cancellation and authorization.
A selection enables ALL, ANY and NOT by default. A complete paginated query retains its conjunction-only default.

### Compare one whole value

`eq` compares a whole array or object. `in` tests whether that whole value equals one of the supplied candidates.
Array order matters; object insertion order does not. Number, bigint, string, Date and negative zero retain their types.

```ts runnable
import * as query from '@okikio/query';
import * as schema from '@okikio/schema';

const Tags = query.selection({
  fields: { tags: query.field(schema.array(schema.string())) },
  filters: { tags: [query.eq, query.in] },
});
const exact = await Tags.create({
  filter: Tags.condition('tags', 'eq', ['software', 'canada']),
});
const candidates = await Tags.create({
  filter: Tags.condition('tags', 'in', [['software', 'canada'], ['hardware']]),
});
console.log(await Tags.evaluate(exact, { tags: ['software', 'canada'] }));
console.log(await Tags.evaluate(candidates, { tags: ['hardware'] }));
console.log(await Tags.evaluate(exact, { tags: ['canada', 'software'] }));
```

```text output
true
true
false
```

The same structured operands work in complete query parameters. The `~json:` codec uses tagged plain objects, arrays,
Dates, bigint and negative zero. It never calls ordinary getters or custom `toJSON` functions. Cycles, sparse arrays,
functions and unsupported class instances reject. Literal objects with keys such as `$date` remain literal data.

Use `copyValue(value, limits?)` for an owned data copy and `valueKey(value, limits?)` for a deterministic typed key.
Copied records and arrays are frozen. Dates are independent copies but still have Date setters. Checked query operands
retain their own private snapshots; reading an object-valued operand returns a copy so changing a Date cannot alter
the retained query.

To retain a filter before running its schemas, use `Selection.snapshot(authoredFilter)` or `snapshot(Selection,
authoredFilter)` from `@okikio/query/selection`. This copies authored expression data with a separate complete-expression
budget. Pass the copy to `Selection.create({ filter })` when it is time to validate and admit the request.

### Keep related conditions on the same item

Declare an element selection under `collections`, then call the parent selection's `some`, `every` or `none`.
Each child expression is checked against the element's fields. Conditions inside it describe the same item.
An empty collection satisfies `every` and `none`, and does not satisfy `some`. Missing or invalid collections remain
unknown. The existing root `query.none(a, b)` continues to mean Boolean NOR.

A parent that only queries child collections can use `fields: {}`. Declare the fields on the child selection where
its conditions apply; the parent still validates collection names and preserves each child's scope.

```ts runnable
import * as query from '@okikio/query';
import * as schema from '@okikio/schema';

const Item = query.selection({
  fields: { quantity: query.field(schema.number()) },
  filters: { quantity: [query.gte] },
});
const Orders = query.selection({ fields: {}, collections: { items: Item } });
const selected = await Orders.create({
  filter: Orders.some('items', Item.condition('quantity', 'gte', 2)),
});
console.log(await Orders.evaluate(selected, { items: [{ quantity: 3 }] }));
console.log(await Orders.evaluate(selected, { items: [] }));
console.log(await Orders.evaluate(selected, {}));
```

```text output
true
false
unknown
```

Use `query.field(schema, { path: ['context', 'browser'] })` for an explicit nested path. Without a path, a name such as
`'context.browser'` is one literal key. Collection paths can be declared as
`collections: { items: { selection: Item, path: ['order', 'items'] } }`.
`Selection.get(record, field)` exposes the same own-property lookup as a present, missing or invalid result; it borrows
the present value and does not run its schema. See the [correlated selection example](https://github.com/okikio/utils/blob/main/docs/packages/query.md#keep-item-conditions-together).


## Read an allowed search

Allow only name equality and bounded offset pages. Parse the caller's URL, apply that exact operation to local people,
then reject an unknown filter before searching. Validation describes allowed operations; the array provider performs them.

After installing the package, save this example as `example.ts` and run `deno run example.ts`.
For the JSR installation, also run `deno add jsr:@okikio/schema`.

`parse()` means “read and validate this request,” not “run this search.” The returned filter is data describing
conditions. `conjunction()` reads conditions joined by AND: every condition must match.
It returns an empty list when no filter was supplied, and `undefined` for an OR or NOT group. This example's definition
allows only AND groups, so its array provider can safely use `every()` on that list. It applies every condition rather
than silently using only the first one.

```ts runnable=example.ts
import * as query from '@okikio/query';
import * as schema from '@okikio/schema';

// This is the public search vocabulary, not the database table definition.
const Search = query.define({
  fields: {
    name: query.field(schema.string()),
  },
  filters: { name: [query.eq] },
  pagination: query.offset({ defaultLimit: 2, maximumLimit: 10 }),
});

// Treat URL parameters as untrusted input. parse() checks the field, operator,
// operand and page limit, then returns data that this provider understands.
const checked = await Search.parse(
  new URL('https://example.test/people?filter[name]=Ada&limit=2'),
);

if (checked.pagination.kind !== 'offset') {
  throw new Error('This provider supports offset pages.');
}

// conjunction() reads a list of conditions that must ALL match.
// This definition permits AND groups only; never flatten OR or NOT into AND.
const conditions = query.conjunction(checked.filter);
if (conditions === undefined) {
  throw new Error('This provider needs an AND-only filter.');
}

// Parsing does not retrieve people. These array operations are the provider.
const people = [
  { name: 'Ada' },
  { name: 'Lin' },
];
const matches = people.filter((person) => {
  return conditions.every((condition) => person.name === condition.value);
});
const { offset, limit } = checked.pagination;
const rows = matches.slice(offset, offset + limit);

console.log(JSON.stringify(rows));

// A disallowed field is rejected before it reaches the provider.
try {
  await Search.parse(
    new URL('https://example.test/people?filter[password]=secret'),
  );
} catch (error) {
  if (!(error instanceof query.QueryValidationError)) throw error;
  console.log('Unknown filter rejected before searching');
}
```

```text output
[{"name":"Ada"}]
Unknown filter rejected before searching
```

The URL supplies a name and a page bound. Query checks which fields and operators are allowed, then returns ordinary
checked data. Our array provider applies that exact equality and page. `Search.parse()` only checks the request; it retrieves no rows.
The optional `@okikio/query/postgres` compiler can translate that checked request into SQL, which the application executes.
The rejected password filter never reaches the provider. A production adapter must preserve every operation enabled
by its definition and add trusted tenant/access restrictions separately.


A definition says what callers may request. A parsed value contains `{ filter?, order, fields, pagination }`. The field
schema validates an operand; Query validates whether that field, operator, sort, projection, and page are allowed
together.

## Author the same request without URL notation

`condition()` keeps field names, enabled operators, and operand types connected. `create()` validates the complete
request and supplies omitted defaults.
Here `eq` means “equals” and `gte` means “greater than or equal to.” The request
means “name equals Ada OR score is at least 90.” `or()` supplies that OR;
`and()` requires every condition and `not()` reverses a condition. The first
printed value, `2`, counts the two conditions, not two matching people. The
second, `true`, checks that encoding and parsing preserve this request.

A **tree** is a group containing other groups or conditions. This request has an OR group at the top, with two
conditions beneath it. A **leaf** is a condition with no children; the tree describes a request and does not yet search
people. See [the expression walkthrough](https://github.com/okikio/utils/blob/main/docs/packages/query.md#read-an-expression-as-a-tree-of-decisions) for a nested
AND/OR/NOT rule and the difference between recognizing a leaf and comparing its value.

```mermaid
flowchart TD
    Or["OR: or / any"] --> Name["name equals Ada"]
    Or --> Score["score is at least 90"]
```

```ts runnable
import * as query from '@okikio/query';
import * as schema from '@okikio/schema';

// Expose only the supported fields and operators; a client cannot name
// arbitrary data fields.
const Search = query.define({
  fields: {
    name: query.field(schema.string()),
    score: query.field(schema.number()),
  },
  filters: { name: [query.eq], score: [query.gte, query.between] },
  expressions: ['all', 'any', 'not'],
  pagination: query.offset(),
});

// Build and validate the request using the same definition as URL callers.
const value = await Search.create({
  filter: query.or(
    Search.condition('name', 'eq', 'Ada'),
    Search.condition('score', 'gte', 90),
  ),
  pagination: { kind: 'offset', limit: 10 },
  fields: ['name'],
});
// Inspection counts conditions. It does not count matching people.
console.log(Search.inspect(value).expression.leafCount);

// A saved URL should describe the same checked request after being read back.
const restored = await Search.parse(Search.encode(value));
console.log(Search.stringify(restored) === Search.stringify(value));
```

```text output
2
true
```

A scalar operator requires one value, `between` requires a pair, `in`/`nin` require a nonempty list, and
`isNull`, `isNotNull`, `exists` and `isMissing` take no operand. These rules apply to types and runtime validation. A condition helper constructs
authoring data; the complete request becomes checked data only after `create()` succeeds.

## Choose the Boolean question your filter asks

`and()` and `all()` are the same function: every child must match. `or()` and `any()` are the same function: at least
one must match, including when both match. `none()` is the same function as `nor()`: no child may match. Existing
callers of `all()` and `any()` keep the same behavior; these names do not select different expression engines.

`and(or(a, b), c)` means “(a or b) and c”; `or(a, and(b, c))` means “a or (b and c).”
Each call creates one group, and the outer call combines its children's answers last. See the
[typed authoring and URL example](https://github.com/okikio/utils/blob/main/docs/packages/query.md#choose-which-conditions-belong-together).

| Builder | Meaning | Number of children |
| --- | --- | --- |
| `and()` / `all()` | Every condition matches | One or more |
| `or()` / `any()` | At least one condition matches | One or more |
| `not()` | Reverse one child's answer | One |
| `nor()` / `none()` | None of the conditions match | One or more |
| `nand()` | At least one condition does not match | One or more |
| `xor()` | Exactly one of two conditions matches | Exactly two |
| `xnor()` | Two conditions have equal answers | Exactly two |

For example, XOR is useful when a notification rule must select email or SMS, but not both. XNOR accepts both enabled
or both disabled. Binary arity avoids confusing “exactly one” with “an odd number” for three or more inputs. The
[complete notification example and truth table](https://github.com/okikio/utils/blob/main/docs/packages/query.md#choose-inclusive-exclusive-or-inverted-logic)
show every answer and a working evaluator.

These builders construct rule data; `inspect()` measures it and `/expression`'s `evaluate()` combines your leaf
comparisons into one Boolean. They do not retrieve records. The stored and URL expression kinds remain `all`, `any`
and `not`; enable those underlying kinds in the collection definition when using the composed builders. NOR is NOT OR,
NAND is NOT AND, and XOR/XNOR repeat child expressions while composing those existing kinds.

The repeated occurrences count toward depth and leaf budgets and can repeat a comparison. Comparisons should return
the same Boolean for the same record and leaf, without writes or other effects. Short-circuiting can skip comparisons;
inspection still counts the complete expanded tree. PostgreSQL comparisons can additionally yield unknown for NULL,
so the standalone two-valued truth table does not replace the SQL rules below.

`conjunction()` solves a different, narrower job: read a checked AND-only filter as a flat list. It returns a frozen
empty list for no filter and `undefined` if an OR or NOT prevents that view. It does not build or evaluate a rule.
Use the full `value.filter` tree when an adapter supports those groups; do not treat `undefined` as permission to drop
the caller's filter. No flattening step is required before full-tree evaluation.

## Compile a checked request for PostgreSQL

The optional `postgres` entry translates the checked query vocabulary into a
parameterized SELECT statement. Your application owns its PostgreSQL driver,
connection lifetime, transaction, row decoding, timeout, and access policy.
This adapter adds no database dependency to the root query import.

```ts
import * as query from '@okikio/query';
import * as pg from '@okikio/query/postgres';
import * as schema from '@okikio/schema';

const Search = query.define({
  fields: {
    id: query.field(schema.number(), { sortable: true }),
    name: query.field(schema.string()),
  },
  filters: { name: [query.contains] },
  order: [query.asc('id', { tiebreaker: true })],
  pagination: query.offset({ defaultLimit: 20, maximumLimit: 100 }),
});

// Check this once when binding an endpoint, before it accepts client requests.
const support = Search.validateAdapter(pg.capabilities);
if (!support.valid) {
  throw new Error(
    'This query requests unsupported PostgreSQL adapter features.',
  );
}

const checked = await Search.parse(
  new URLSearchParams('filter[name][contains]=Ada'),
);

const statement = pg.compile(checked, {
  // The application chooses the relation and private columns; clients choose
  // only public fields.
  table: ['public', 'people'],
  columns: { id: 'person_id', name: 'display_name' },
});

console.log(statement.text, statement.values);
// With postgres.js, pass text and values separately to database.unsafe().
// Do not interpolate the values into the SQL text.
```

The compiler supports bounded offset and cursor pages, simple field selection,
the original 15 scalar operators, and ALL/ANY/NOT groups. Presence operators, structured operands and explicit paths require a different adapter. Resource fieldsets still require
an application projection. Identifiers come from your mapping and are quoted; operands use
numbered placeholders. Text contains/prefix/suffix comparisons treat `%`, `_`,
and backslash literally. Case conversion and collation follow PostgreSQL.

Equality and list membership use null-safe distinctness. Other comparisons use
SQL's three-valued logic: a comparison with NULL is unknown, including under NOT,
and a WHERE clause drops that row. Sorts use NULLS LAST in both directions.
Operands must be strings, finite numbers, booleans, bigint, or null. Text
operators require strings. Applications needing timestamps should use explicit
validated scalar representations that their database column accepts.

This SELECT compiler does not add tenant restrictions. Use a server-owned view,
row-level security, or combine trusted restrictions with the client filter before
creating the checked value. Never let client choices replace the trusted filter.
A unique final sort key gives deterministic ordering within a snapshot; offset
pages can still shift across concurrent writes. Counts and deployment policy
remain with the application.

### Continue in a stable database order

Cursor pages use a lexicographic keyset rather than skipping earlier rows. Declare
an immutable, non-null unique key as the final tiebreaker. Earlier keys may be
nullable and may mix ascending and descending order; PostgreSQL NULLS LAST is
part of the contract. The compiler checks the order shape and rejects a null
final boundary key. The application must enforce actual uniqueness and
immutability in its database model.

**Lexicographic** means compare the first sort key, then use the next key when earlier keys tie. For example,
`score DESC, id ASC` puts higher scores first and sorts equal scores by ID. Here is an illustrative ordered set,
with `(80, 42)` chosen as the boundary and a page size of two:

| Position in canonical order | Score | Unique ID | Window relative to `(80, 42)` |
| ---: | ---: | ---: | --- |
| 1 | 95 | 40 | Before |
| 2 | 95 | 41 | Before |
| 3 | 80 | 42 | Boundary, excluded from both windows |
| 4 | NULL | 43 | After |
| 5 | NULL | 44 | After |

Read “before” and “after” in this declared order, not as arithmetic on IDs. NULL scores appear last; the non-null
unique ID still separates those rows. A forward request returns IDs `43, 44`. A backward request fetches the nearest
preceding rows as `41, 40`, then the provider reverses them to present `40, 41`. These rows explain ordering, not a
database measurement or a promise of a fixed snapshot across requests. The code below uses only ID ordering to keep
the signing and compilation steps focused.

```ts
import * as query from '@okikio/query';
import * as pg from '@okikio/query/postgres';
import * as cursors from '@okikio/query/cursor';
import * as hmac from '@okikio/hash/hmac';
import * as schema from '@okikio/schema';

const Search = query.define({
  fields: { id: query.field(schema.number(), { sortable: true }) },
  order: [query.asc('id', { tiebreaker: true })],
  pagination: query.cursor({ defaultLimit: 20 }),
});

// Demo key only. In a service, borrow a persistent signing key from its owner.
const signer = await hmac.create(
  'sha256',
  crypto.getRandomValues(new Uint8Array(32)),
);

// A token is valid only for this contract, order, provider policy and
// authorized context.
const binding = {
  contract: 'people.v1',
  order: Search.order,
  semantics: 'postgres;nulls-last;immutable-unique-id',
  context: 'authorized-tenant-and-filter-digest',
  values: schema.array(schema.number(), { minLength: 1, maxLength: 1 }),
};

// The application owns key rotation, token size, expiry and the clock.
const keyPolicy = {
  keys: [{ id: 'current', signer }],
  activeKey: 'current',
  maximumKeys: 1,
  maximumTokenBytes: 4096,
  expiresIn: 60_000,
  now: Date.now,
};
const cursor = cursors.create(binding, keyPolicy);

// Use the last fetched row's ordered keys to create the next token.
const token = await cursor.encode([42]);
const checked = await Search.create({
  pagination: { kind: 'cursor', cursor: token, limit: 20 },
});

// Authenticate the token before returning SQL and separately bound parameter
// values.
const statement = await pg.compilePage(checked, {
  table: ['public', 'people'],
  columns: { id: 'person_id' },
}, cursor);

console.log(statement.text, statement.values);
```

The existing cursor codec authenticates contract, order, provider semantics,
authorized filter/tenant context, expiry, and ordered key values. Rebuild that
binding from server-owned policy for each authorized query; a valid token is not
an access grant. `compilePage()` authenticates the opaque token before compiling.
Use `compile()` with `continuation: { values }` only when the boundary has already
been authenticated and validated by a trusted owner. A raw cursor token without
that boundary rejects. The initial page has no token or continuation.

For previous pages, pass `direction: 'before'` to `compilePage()`. SQL then fetches
the nearest preceding rows in reversed order, with NULLS FIRST. When
`statement.reversed` is true, reverse the fetched rows before presenting them in
canonical order. Use the first canonical row's keys for another previous page,
and the last row's keys for the next page. Keyset traversal avoids offset shifts
caused by inserts before a boundary; updates to sort keys still require a
transaction snapshot or an application consistency policy.

To build a page token, the provider needs the values it sorted by. If the client did not ask to see those
fields, fetch them for the token and leave them out of the response. The compiler uses the fields you request;
it does not add sort fields or invent row keys.

A keyset predicate does not guarantee a range scan. The final non-null unique key
uses a plain comparison so a single-key cursor can become an index condition.
Nullable multi-key alternatives may still become residual filters, depending on
indexes, collation, and PostgreSQL's plan. Inspect EXPLAIN ANALYZE with the actual
index and data distribution before claiming that a deep page avoids scanning a
prefix. [PostgreSQL's ordering rules](https://www.postgresql.org/docs/current/queries-order.html)
and [LIMIT/OFFSET behavior](https://www.postgresql.org/docs/current/queries-limit.html)
describe the underlying contracts.

### Measure the database work

From the repository checkout, set `UTILS_BENCH_DATABASE_URL` to an explicitly
disposable PostgreSQL database. The optional
[SQL benchmark](https://github.com/okikio/utils/blob/main/bench/query/postgres.bench.ts) creates a unique 20,000-row
fixture, reads the same twenty rows through a deep offset and through a keyset,
and drops its own tables when it finishes. It borrows that database and closes
its connection pool. Run each mode separately:

```sh
node bench/query/postgres.bench.ts
node bench/query/postgres.bench.ts --explain
```

The first mode measures SQL execution and result transfer for both a base
relation and a unique-key join. The second prints EXPLAIN ANALYZE/BUFFERS plans, so compare rows visited and index
conditions as well as duration. These are local observations rather than
production latency guarantees. In particular, the fixture's single non-null
primary key does not prove range scans for nullable composite ordering.

To measure compiler CPU separately, run
`node packages/query/postgres.bench.ts`. Its fixtures cover up to 32 keyset keys
and sixteen joins; database setup, execution, and token signing are excluded.

### Join a unique related record without multiplying pages

An application can add explicit INNER or LEFT joins and expose joined columns
through the same public field map. Every join target must match at most one row
per incoming row. The compiler requires `cardinality: 'one'` as an explicit
application assertion; it does not inspect database constraints. Back that
assertion with a PRIMARY KEY or UNIQUE constraint over the complete joined target
key. Many people may share one account; each person still occupies one page row.

The following illustrative relationship shows two people sharing account 7. Each person can match at most one
account because `accounts.id` is unique. The third person has no matching account. With LEFT JOIN, that person is
still one result row and its account name is NULL:

```mermaid
flowchart TD
    Person10["Person 10: account_id = 7"] --> Account7["Account 7: unique accounts.id"]
    Person11["Person 11: account_id = 7"] --> Account7
    Person12["Person 12: no matching account"] --> Missing["LEFT JOIN keeps person 12; name = NULL"]
```

Read each arrow as the lookup for one person, not a request to append every account. The diagram omits other columns
and shows an application-enforced database constraint. `cardinality: 'one'` asserts that constraint to the compiler;
it does not create or verify it. If several accounts could match one person, the join would multiply that person's
rows and change what the page counts. Query rejects declared to-many joins rather than claiming parent pagination
remains unchanged.

```ts
import * as query from '@okikio/query';
import * as pg from '@okikio/query/postgres';
import * as schema from '@okikio/schema';

const Search = query.define({
  fields: {
    id: query.field(schema.number(), { sortable: true }),
    name: query.field(schema.nullable(schema.string())),
  },
  order: [query.asc('id', { tiebreaker: true })],
  pagination: query.offset({ defaultLimit: 20 }),
});

const checked = await Search.create();

const statement = pg.compile(checked, {
  table: ['public', 'people'],
  alias: 'p',
  columns: {
    id: 'person_id',
    name: { relation: 'a', column: 'display_name' },
  },
  joins: [{
    table: ['public', 'accounts'],
    alias: 'a',
    kind: 'left',
    cardinality: 'one',
    on: [{
      left: { relation: 'p', column: 'account_id' },
      right: { relation: 'a', column: 'id' },
    }],
  }],
});
```

Here the offset query exposes `id` and the related account `name`. LEFT retains people without accounts; their
account name is null. INNER removes them. Each ON pair connects an already
declared alias to the new target. Unknown/duplicate aliases, disconnected joins,
and to-many cardinality reject. Joins and physical identifiers are trusted
configuration; clients cannot introduce them. A to-many child collection needs
a separate query or an explicitly modeled row relation, rather than silently
changing what the parent page counts.

## Choose the capability you need

| Import                     | Consumer job                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `@okikio/query`            | Define a collection search and use typed or HTTP input through one facade.                                                          |
| `@okikio/query/selection` | Define and evaluate independent record selection with presence, paths and correlated collection predicates. |
| `@okikio/query/value` | Copy bounded portable values and construct deterministic typed grouping or comparison keys. |
| `@okikio/query/definition` | Declare fields, sort defaults, page policies, and the complete search contract.                                                     |
| `@okikio/query/operators`  | Reuse the named operator declarations without importing a complete definition.                                                      |
| `@okikio/query/expression` | Build AND/OR/NOT, NOR/NAND and binary XOR/XNOR rules, inspect them, or evaluate domain-owned leaves. No schema or data source is required. |
| `@okikio/query/pagination` | Parse and encode bounded pages independently with `cursor`, `offset`, `pagination`, `parse`, `safeParse`, and `encode`.             |
| `@okikio/query/url`        | Use functional `parse(policy, input)`, `safeParse`, `encode(policy, value)`, and `stringify` with a separately imported definition. |
| `@okikio/query/types`      | Share the same policy, authoring, result, and adapter contracts.                                                                    |
| `@okikio/query/postgres`   | Compile checked filters, keyset or offset pages, and trusted to-one joins into bound PostgreSQL SELECT statements. |
| `@okikio/query/cursor`     | Authenticate ordered continuation keys against a caller-owned query, tenant, expiry, and signing-key policy. |

## Definition operations

| Operation                                                       | Contract                                                                                                                    |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `Search.parse(input)`                                           | Validate a URL, URLSearchParams, or documented plain wire record; returns a promise for `QueryValue`.                       |
| `Search.safeParse(input)`                                       | Same validation as `parse`, with `{ success, value }` or `{ success: false, issues }`.                                      |
| `Search.condition(field, operator, ...operand)`                 | Author a field condition with the definition's field/operator/input types.                                                  |
| `Search.create(input?)`, `Search.safeCreate(input?)`            | Validate semantic input and apply definition defaults.                                                                      |
| `Search.encode(value)`                                          | Encode checked output as URLSearchParams. Field transforms need a supported inverse if they cannot accept their own output. |
| `Search.normalize(value)`                                       | Create a canonical query without changing authored tree order or sort priority.                                             |
| `Search.stringify(value)`                                       | Encode canonical identity as ordinary URL text, not a cryptographic digest.                                                 |
| `Search.inspect(value)`                                         | Return authored structure, measured expression dimensions, and a separate canonical query.                                  |
| `Search.document()`, `Search.wireSchema()`                      | Describe fields, grammar, permissions, and budgets without contacting a provider.                                           |
| `Search.requirements()`, `Search.validateAdapter(capabilities)` | Check that a provider can preserve this definition's declared semantics.                                                    |

The output is data. It holds no live resource, opens no connection, and does not own cancellation. Parsing is
asynchronous because a field's Standard Schema validator may be asynchronous.

## Practical defaults and limits

Fields are selectable and unsortable by default. Filtering is disabled until an operator is declared for that field.
Boolean input defaults to ALL; enable ANY and NOT when the provider supports them. Pagination is explicit; each page
policy defaults to 50 results and permits at most 200.

Query input defaults to 20 filter leaves, 5 client sorts, 100 selected fields, 100 values per filter, 4096 characters
per string/bigint, 200 URL parameters, expression depth 8, and 100 siblings. Structured values have separate limits
of depth 8, 1,024 value/key nodes and 65,536 encoded UTF-8 bytes. These limits bound work before provider execution.
Unknown unrelated outer URL parameters are ignored so search can coexist with other endpoint controls. Unknown filter
fields, unsupported operators, and invalid requested values are errors.

`QueryValidationError` carries stable issue codes and paths. Use `safeParse` or `safeCreate` to display those issues.
Definition mistakes and invalid helper arguments throw at authoring time. A cursor remains opaque: a codec and
data-source adapter must authenticate it, check expiry, and implement stable traversal.

## Preserve transformed fields

A Standard Schema describes validation and transformation in one direction. Query accepts those validators directly,
including `@okikio/schema` readers. If a transform cannot accept its own output, use an owned `@okikio/schema/codec`
directly in `field()` or provide a typed synchronous `encode` inverse. A codec's encode direction must be synchronous
for URL encoding. Returned wire values pass through Query's bounded typed codec. Plain records and dense arrays are
admitted only when the field schema accepts them; custom serialization is never called.

Query's Standard Schema validator consumes wire input and returns `QueryValue`. Field `jsonSchema` metadata documents
the field's accepted input, while `outputJsonSchema` describes its JSON output when a transform cannot supply that
representation. Metadata is an explicit author contract; a Date or bigint value still needs an actual JSON-compatible
representation before it can be exported as JSON.

## Validation and documentation

`Search.wireSchema()` describes HTTP parameter names, syntax, examples and parser budgets. Use it explicitly for OpenAPI
documentation, for example `endpoint.input(Search, { jsonSchema: Search.wireSchema() })`. The document includes Query
extension metadata and broad descriptions of tagged values. It cannot validate the JSON decoded from a `~json:` operand
or reproduce the full URL/URLSearchParams/entry/record input contract.

HTTP documentation copies field schemas into separate parameter locations. A resource identifier, anchor or reference
would be duplicated or lose its original scope there, so `wireSchema()` rejects those field documents by name. Supply
inline `jsonSchema` metadata with the field's constraints for HTTP documentation. Resource-based `outputJsonSchema`
metadata remains available for the parsed output projection.

For that reason, Standard JSON Schema **input conversion throws**, naming an affected representation and field.
`Search.parse()`, `safeParse()` and `~standard.validate()` continue to validate all supported inputs. Documentation does
not bypass runtime field checks. A bare Query validator in a public endpoint fails automatic OpenAPI projection until
the endpoint supplies its explicit wire document.

Standard JSON Schema output conversion describes the parsed **structural type** in draft 07 or draft 2020-12. It retains
field constraints, operator membership, list arity, expression kinds/depth/immediate-child limits, selection
permissions, sort and stable-field membership, and pagination variants. An opaque or JavaScript-only scalar output fails
conversion with its field name. A field document containing relative `$ref` values needs an absolute resource `$id`
before embedding. Each complete field document is stored once and referenced by its operators, preserving nested
resource IDs as well as root IDs. Identical complete documents are shared across fields. Different field documents
cannot reuse a resource ID or anchor, even for an identical nested fragment; give them distinct identifiers or share the
same complete document.

Output JSON validation does not replace `parse()` or `create()`. The parser also checks total filter leaves across the
tree, total selected fields across resource sets, unique sort fields, wire lengths/parameter counts and relationships
such as `offset = (page - 1) * limit`. For example, a tree with two groups of two leaves can satisfy each group's
structural limit while exceeding a total budget of three filters. A page object can have valid integer fields yet
disagree with its calculated offset. Field transforms may add their own executable rejection rules.

The consumer tests validate real parsed and authored results using strict Ajv in both supported drafts and include those
structural counterexamples. Revalidating normalized output as raw wire input is not the same operation; use `create()`
for semantic authoring and `parse()` for wire input.

Continue with the [model](https://github.com/okikio/utils/blob/main/docs/packages/query.md) and [cookbook](https://github.com/okikio/utils/blob/main/docs/packages/query.md) for complete standalone and composed
examples, including a real array adapter, pages, URLs, transformed fields, and provider checks.

## Dates in typed URL values

Typed filters intentionally preserve a caller's native Date. Encoding writes its canonical ISO spelling; decoding
constructs a Date only when re-serializing it produces that exact spelling and the epoch value is finite. That check
rejects rollover dates and alternative spellings without changing the promised decoded type. A Temporal instant is a
different application type and belongs in an explicit field codec. Query's other regular expressions describe URL
operators, identifiers, and numeric value text, rather than calendar semantics.

## Use the same search contract with another provider

A search screen authors typed filters, while a public URL supplies untrusted text. Both can describe the same allowed
request through one definition.

Use Definition to declare allowed fields, Expression for typed authoring, URL for external syntax, and Pagination for
cursor policy. The storage provider still executes the query.

A validated request is not authorization or SQL. The application must enforce tenant access and the provider must
translate only the allowed operations.

## Choose an entry point

Use the table to find a focused import for the job you need. Contract links open the exact public source, including its
options and types.

| Import                     | Use it to                                                                      | Exact contract              |
| -------------------------- | ------------------------------------------------------------------------------ | --------------------------- |
| `@okikio/query`            | Use the package entry shown in the complete examples above.                    | [Contract](./mod.ts)        |
| `@okikio/query/definition` | Declare allowed fields, operators, sorting, and limits.                        | [Contract](./definition.ts) |
| `@okikio/query/operators`  | Select supported filter operations for a query definition.                     | [Contract](./operators.ts)  |
| `@okikio/query/types`      | Import public types for this capability; this entry does not start work.       | [Contract](./types.ts)      |
| `@okikio/query/expression` | Author typed filter expressions without URL syntax.                            | [Contract](./expression.ts) |
| `@okikio/query/pagination` | Construct and check pagination and cursor policy.                              | [Contract](./pagination/mod.ts)       |
| `@okikio/query/url`        | Parse and serialize query URLs against an explicit definition.                 | [Contract](./url/mod.ts) |
| `@okikio/query/cursor`     | Sign and verify bound, expiring pagination cursors with explicit key rotation. | [Contract](./cursor.ts)     |

## Authenticate a continuation token

A cursor is a next-page bookmark: it records where the previous page ended.
The provider needs a stable order and a unique tie-breaker so equal sort values
do not skip or repeat records. Here the unique ID supplies that tie-breaker.
The token is bound to the query contract and trusted tenant/filter context, so a
bookmark from one search is not accepted as a bookmark for another.

HMAC signs the token so the server can detect changes. It does not hide the
contents or authorize the caller. The server must still check access to the
underlying records. This complete example signs and reads one local bookmark;
it does not perform a database query.

```ts runnable=cursor-bookmark.ts
import * as schema from '@okikio/schema';
import { asc } from '@okikio/query';
import { create } from '@okikio/query/cursor';
import * as hmac from '@okikio/hash/hmac';

// A local demonstration key; a service must borrow a persistent signing key.
const signer = await hmac.create(
  'sha256',
  crypto.getRandomValues(new Uint8Array(32)),
);

// Bind this bookmark to the query, its ordered keys and the authorized context.
const cursor = create({
  contract: 'people.v1',
  order: [asc('id', { tiebreaker: true })],
  semantics: 'binary-text;nulls-last;unique-id',
  context: 'authorized-tenant-7|active-only',
  values: schema.string({ maxLength: 128 }),
}, {
  keys: [{ id: 'current', signer }],
  activeKey: 'current',
  maximumKeys: 2,
  maximumTokenBytes: 4096,
  expiresIn: 60000,
  now: Date.now,
});

// Signing produces a bookmark; decoding verifies it and returns the original key.
const token = await cursor.encode('last-person-id');
console.log(await cursor.decode(token));
```

```text output
last-person-id
```

The example creates a temporary key. A service supplies its owned persistent key policy so tokens remain valid across
requests and restarts. Keep retired keys in `keys` while old tokens remain valid; encoding selects `activeKey` and
decoding tries only the addressed authorized key. `maximumKeys` bounds retained signers. There is no global key cache or
implicit key generation.

The versioned envelope authenticates the contract revision, exact sort priority, provider semantics, caller-selected
context, expiry and typed key values. Reusing a token with a different binding rejects with `CursorError`. Expiry uses
explicit safe epoch milliseconds; the exact expiry instant is rejected. Set `expiresIn` to null deliberately when no
expiry is required. Invalid clock and signer/codec defects keep their original errors. Authentication runs before
application-value validation. The token is visible data, not encryption: choose an opaque digest rather than placing
private tenant/filter details in its context.

`maximumTokenBytes` bounds the complete ASCII token, including identity and tag, before decoding; encoding checks both
the unsigned prefix and complete token. Application codecs must encode a scalar or a flat scalar list. The list length
must match the sort count. Query's tagged wire representation preserves empty strings, commas, finite numbers including
negative zero, bigint and valid Dates. Use an explicit codec when application objects need a scalar/list wire shape.

The last sort must be the sole unique tiebreaker, but the application must prove that uniqueness in its data source.
`semantics` records its null/collation policy; the codec does not derive SQL predicates, inspect database collation or
authorize a tenant. Select context from authorized, normalized query data before creating the codec. A signed token from
the wrong context cannot bypass those checks.

## Measure authenticated continuations

The focused benchmarks measure signed cursor encode/decode for 1, 4 and 8 order keys and query URL round trips with 1,
32 and 100 repeated values, plus rejection at 101. The benchmark compares against native signer over raw values. Raw
signatures omit expiry, context binding and cursor-envelope validation.

From the repository root, run the package's tests before you collect timings:

```sh
deno task --cwd=packages/query test
deno task --cwd=packages/query bench
```

These commands use package-owned fixtures and development dependencies. The
[benchmark protocol](https://github.com/okikio/utils/blob/main/docs/benchmarks/01-running.md#choose-a-comparison-that-answers-the-question) explains fair
comparisons, raw report collection and the limits of local measurements.

### Focused imports for reports

- `@okikio/query/selection` declares filters and selected fields for reports that scan every matching record.
- `@okikio/query/value` copies a typed query value or compares its canonical key outside a paginated query.
