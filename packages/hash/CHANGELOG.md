# @okikio/hash

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/streams (npm)@0.1.5, @okikio/worker (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/streams (npm)@0.1.4, @okikio/worker (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/streams (npm)@0.1.3, @okikio/worker (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/streams (npm)@0.1.2, @okikio/worker (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/context (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/streams (npm)@0.1.1, @okikio/worker (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- [2618b5e3](https://github.com/okikio/utils/commit/2618b5e3c92548f3eaf17e5eafcd5f89fed73785) Add entry points that pin one hash backend with no fallback: `/packed` (the WebAssembly module embedded in the JavaScript), `/native` (`node:crypto`), `/portable` (pure JavaScript) and `/web` (Web Crypto, asynchronous), beside the existing `/wasm`. Export the raw modules as `@okikio/hash/wasm/<family>.wasm` for hosts and bundlers that import WebAssembly directly. Add KMAC128 and KMAC256 to the `sha3` family.

  The `fast` family loads a second build that uses the WebAssembly wide-arithmetic feature where the host has it (Bun, Firefox 155). rapidhash runs 5 to 7 times faster there, and short XXH3 inputs up to 2.6 times faster. Results are the same. The raw build is exported as `@okikio/hash/wasm/fast-wide.wasm`.
- [74e79666](https://github.com/okikio/utils/commit/74e79666241000b93a20658e541c914d57e54026) Add WebAssembly hash families built from maintained Rust crates, each with its own entry point: `sha2`, `sha3`, `blake`, `legacy`, `national`, `contest`, `fsb`, `mac`, `fast` and `checksum`. Together they cover every SHA-2 and SHA-3 variant, SHAKE, cSHAKE, TurboSHAKE, KangarooTwelve, BLAKE2 and BLAKE3 with keys and any BLAKE3 output length, MD2 to MD5, SHA-1 with collision detection, RIPEMD, Tiger, Streebog, GOST R 34.11-94, SM3, Kupyna, BelT, bash-hash, Ascon, Grøstl, JH, Skein, Shabal, Whirlpool, FSB, SipHash, HighwayHash, xxHash, rapidhash, SeaHash, FNV-1a, all 113 RevEng CRCs, Adler-32 and Fletcher-16. Each family exports `hash`, `create`, `ready` and `backend`. Calls are synchronous: they use `node:crypto` or `@noble/hashes` until the packed module has loaded, and `node:crypto` for SHA-1 and SHA-2 inputs of 512 bytes or more. Each family also has a `/wasm` entry point that loads nothing until `ready()`, accepts a module you loaded yourself and never falls back. `@okikio/hash/base64` and `@okikio/hash/hex` provide the strict encodings on their own, using the host's native codec where it has one.

  Breaking: `sha3.create`, `blake.create` and `checksum.create` now need an algorithm name. BLAKE names now carry the output size (`blake2b-512`, `blake2s-256`). `checksum.create` takes RevEng names (`CRC-32/ISO-HDLC`, `CRC-32/ISCSI`) and returns a byte hasher; `crc32` and `crc32c` still return numbers.
- [d33c7739](https://github.com/okikio/utils/commit/d33c773954105601432725da5cafe0122fd47129) CRC-32/ISO-HDLC runs on the host's built-in `zlib.crc32()` where it exists (Node.js, Deno and Bun). It uses the CPU's carry-less multiply: 5 to 99 GB/s at 1 MiB, against about 2 GB/s for WebAssembly. The automatic entry uses it from 4 KiB in Deno and Node and from 512 B in Bun, where it beats the module, and for incremental states. A new `@okikio/hash/checksum/native` path runs it alone.
- [99ab878f](https://github.com/okikio/utils/commit/99ab878fa94bb5bb4d54d6089291fa5b747c8d3e) Public names now say what they do, and type names follow one rule: a type inferred from a schema ends in `Type`, and
  an interface for behavior or options uses the plain noun. There are no aliases. Change each call site as listed.

  | Package | Before | After |
  | --- | --- | --- |
  | env | `env.env` | `env.ambient` |
  | result | `result.getOr`, `result.getOrElse` | `result.unwrapOr`, `result.unwrapOrElse` |
  | scheduler | `mapPooledOrdered`, `mapPooledUnordered`, `runBoundedQueue` | `mapOrdered`, `mapUnordered`, `each` |
  | scheduler | `QueueRef` | `QueueReference` |
  | http | `request.DefaultRequestParsingLimits` | `request.DefaultLimits` |
  | http | `response.statusAny` | `response.anyStatus` |
  | query | `expression.inspectExpression` | `expression.inspect` (the root keeps `inspectExpression`) |
  | server | `http.compareRouteSpecificity` | `http.comparePaths` |
  | server | `client.ClientResponseError` | `client.ProtocolError` |
  | server | `CreateOptionsType` | `CreateOptions` |
  | workflow | `ClientType`, `ActivityRefType`, `ControlOptions` | `Client`, `ActivityItemReference`, `ControlOptionsType` |
  | storage | `StoreType` | `Store` |
  | storage | `Inspection`, `InspectionOptions`, `InspectedRun`, `InspectedAttempts`, `InspectedWaits`, `InspectedProgress`, `InspectedHistory`, `InspectedQueue`, `InspectedHosts` | the same names with `Type` |
  | worker | `SupervisorType`, `GenerationType`, `UnavailableError` | `Supervisor`, `Generation`, `RefusedError` |
  | input | `WalkOptionsType`, `SelectOptionsType`, `AttemptOptionsType`, `MappingOptionsType`, `EditOptionsType` | the same names without `Type` |
  | collection | `StringifyOptionsType` | `StringifyOptions` |
  | schema | `RecursionOptionsType` | `RecursionOptions` |
  | hash | `HasherType`, `SignerType` | `Hasher`, `Signer` |

  `@okikio/utils` re-exports each package, so the same renames apply to its subpaths.

  ```ts
  import * as result from '@okikio/result';
  import { mapOrdered } from '@okikio/scheduler/concurrency';

  const value = result.unwrapOr(result.fail('missing'), 'default');
  for await (const length of mapOrdered({ items: ['a', 'bb'], map: async (text) => text.length, concurrency: 2 })) {
      console.log(value, length);
  }
  ```
- [e2e03e9d](https://github.com/okikio/utils/commit/e2e03e9d2ed9851a51de01aea26defcaf912ee2c) Add `@okikio/hash/<family>/static` for hosts that allow only statically analyzable imports and refuse to compile WebAssembly at runtime, such as Cloudflare Workers. Import the family's `.wasm` file with your bundler (Wrangler and the Cloudflare Vite plugin turn it into a `WebAssembly.Module`) and pass it to `ready()`. The entry point has no `import()`, `import.meta`, `fetch`, embedded module or runtime compile, and refuses bytes and URLs. The default family paths stay dynamic and unchanged. They now look up `node:crypto` on first use instead of at import.
- Publish the first test release on npm and JSR.
- [5fe9b4f0](https://github.com/okikio/utils/commit/5fe9b4f08e2b559de1f31799ce2e79d76e2781d9) Add `@okikio/hash/<family>/shared`: a pool of workers, built on `@okikio/worker/thread`, that hashes many inputs in parallel. `open(ctx, { workers })` starts the pool, and `many(ctx, name, inputs, options)` returns one digest per input, in order. A batch crosses to a worker as one buffer plus offsets, and inputs that are all views of one `SharedArrayBuffer` are not copied. `hash()` splits one BLAKE3 input of 1 MiB or more into subtrees across the workers and merges their chaining values, with the same digest as one pass.

  Short outputs (up to 64 bytes) from the family entry points are now views into a shared 8 KiB slab, as Node.js `Buffer` pools do. Deno allocates every typed array off the JavaScript heap, for about 800 ns; a 64-byte SHA-256 call there drops from 1.8 to 0.55 µs. Copy such an output with `slice()` before transferring its buffer. The pure JavaScript CRC-32 now uses slicing-by-8 and runs 50 to 80 times faster.
- [dfdf5f4e](https://github.com/okikio/utils/commit/dfdf5f4e0a8286033984adbf1ca2cb27273cc0c6) Use the host's built-in `node:crypto` SHA-2 in Deno, Node and Bun for the root, `digest` and `sync` paths, found at run time so browser bundles stay free of Node imports. Small async digests were 12 to 17 times slower than `node:crypto`, and sync digests about 10 times slower; both now run within 1.4 times of it. Browsers keep Web Crypto and Noble, and the Web Crypto path no longer makes a redundant copy of ordinary buffers. Results are unchanged.
- [659e8f43](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [7a6c44d8](https://github.com/okikio/utils/commit/7a6c44d8e52339c1be8ac05d58c9e65522b82776) The worker-pool entry of each hash family is now `/pool` instead of `/shared`. The name says what the entry gives you:
  a pool of workers, each with the family's WebAssembly module. Change the import path; the API is the same.

  ```ts ignore
  // before: import { open } from '@okikio/hash/blake/shared';
  import * as context from '@okikio/context';
  import { open } from '@okikio/hash/blake/pool';

  await using ctx = context.create({ id: 'hashes' });
  await using pool = open(ctx, { workers: 4 });
  const digests = await pool.many(ctx, 'blake3', ['a', 'b', 'c']);
  ```

  `@okikio/utils/hash/<family>/pool` replaces `@okikio/utils/hash/<family>/shared` in the same way. The other subpaths
  do not change. Inside the package, each family's files now sit in one folder (`blake/mod.ts`, `blake/wasm.ts`,
  `blake/pool.ts`, and so on), and the Rust source of the WebAssembly modules is in `packages/hash/rust/`. The module
  bytes are unchanged.
- Updated dependencies: @okikio/context (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/streams (npm)@0.1.0, @okikio/worker (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/streams (npm)@0.0.1-beta.2, @okikio/worker (npm)@0.0.1-beta.2

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/streams (npm)@0.0.1-beta.1, @okikio/worker (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

- [659e8f4](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [e2e03e9](https://github.com/okikio/utils/commit/e2e03e9d2ed9851a51de01aea26defcaf912ee2c) Add `@okikio/hash/<family>/static` for hosts that allow only statically analyzable imports and refuse to compile WebAssembly at runtime, such as Cloudflare Workers. Import the family's `.wasm` file with your bundler (Wrangler and the Cloudflare Vite plugin turn it into a `WebAssembly.Module`) and pass it to `ready()`. The entry point has no `import()`, `import.meta`, `fetch`, embedded module or runtime compile, and refuses bytes and URLs. The default family paths stay dynamic and unchanged. They now look up `node:crypto` on first use instead of at import.
- [2618b5e](https://github.com/okikio/utils/commit/2618b5e3c92548f3eaf17e5eafcd5f89fed73785) Add entry points that pin one hash backend with no fallback: `/packed` (the WebAssembly module embedded in the JavaScript), `/native` (`node:crypto`), `/portable` (pure JavaScript) and `/web` (Web Crypto, asynchronous), beside the existing `/wasm`. Export the raw modules as `@okikio/hash/wasm/<family>.wasm` for hosts and bundlers that import WebAssembly directly. Add KMAC128 and KMAC256 to the `sha3` family.

  The `fast` family loads a second build that uses the WebAssembly wide-arithmetic feature where the host has it (Bun, Firefox 155). rapidhash runs 5 to 7 times faster there, and short XXH3 inputs up to 2.6 times faster. Results are the same. The raw build is exported as `@okikio/hash/wasm/fast-wide.wasm`.
- [dfdf5f4](https://github.com/okikio/utils/commit/dfdf5f4e0a8286033984adbf1ca2cb27273cc0c6) Use the host's built-in `node:crypto` SHA-2 in Deno, Node and Bun for the root, `digest` and `sync` paths, found at run time so browser bundles stay free of Node imports. Small async digests were 12 to 17 times slower than `node:crypto`, and sync digests about 10 times slower; both now run within 1.4 times of it. Browsers keep Web Crypto and Noble, and the Web Crypto path no longer makes a redundant copy of ordinary buffers. Results are unchanged.
- [74e7966](https://github.com/okikio/utils/commit/74e79666241000b93a20658e541c914d57e54026) Add WebAssembly hash families built from maintained Rust crates, each with its own entry point: `sha2`, `sha3`, `blake`, `legacy`, `national`, `contest`, `fsb`, `mac`, `fast` and `checksum`. Together they cover every SHA-2 and SHA-3 variant, SHAKE, cSHAKE, TurboSHAKE, KangarooTwelve, BLAKE2 and BLAKE3 with keys and any BLAKE3 output length, MD2 to MD5, SHA-1 with collision detection, RIPEMD, Tiger, Streebog, GOST R 34.11-94, SM3, Kupyna, BelT, bash-hash, Ascon, Grøstl, JH, Skein, Shabal, Whirlpool, FSB, SipHash, HighwayHash, xxHash, rapidhash, SeaHash, FNV-1a, all 113 RevEng CRCs, Adler-32 and Fletcher-16. Each family exports `hash`, `create`, `ready` and `backend`. Calls are synchronous: they use `node:crypto` or `@noble/hashes` until the packed module has loaded, and `node:crypto` for SHA-1 and SHA-2 inputs of 512 bytes or more. Each family also has a `/wasm` entry point that loads nothing until `ready()`, accepts a module you loaded yourself and never falls back. `@okikio/hash/base64` and `@okikio/hash/hex` provide the strict encodings on their own, using the host's native codec where it has one.

  Breaking: `sha3.create`, `blake.create` and `checksum.create` now need an algorithm name. BLAKE names now carry the output size (`blake2b-512`, `blake2s-256`). `checksum.create` takes RevEng names (`CRC-32/ISO-HDLC`, `CRC-32/ISCSI`) and returns a byte hasher; `crc32` and `crc32c` still return numbers.
- [d33c773](https://github.com/okikio/utils/commit/d33c773954105601432725da5cafe0122fd47129) CRC-32/ISO-HDLC runs on the host's built-in `zlib.crc32()` where it exists (Node.js, Deno and Bun). It uses the CPU's carry-less multiply: 5 to 99 GB/s at 1 MiB, against about 2 GB/s for WebAssembly. The automatic entry uses it from 4 KiB in Deno and Node and from 512 B in Bun, where it beats the module, and for incremental states. A new `@okikio/hash/checksum/native` path runs it alone.
- [7a6c44d](https://github.com/okikio/utils/commit/7a6c44d8e52339c1be8ac05d58c9e65522b82776) The worker-pool entry of each hash family is now `/pool` instead of `/shared`. The name says what the entry gives you:
  a pool of workers, each with the family's WebAssembly module. Change the import path; the API is the same.

  ```ts ignore
  // before: import { open } from '@okikio/hash/blake/shared';
  import * as context from '@okikio/context';
  import { open } from '@okikio/hash/blake/pool';

  await using ctx = context.create({ id: 'hashes' });
  await using pool = open(ctx, { workers: 4 });
  const digests = await pool.many(ctx, 'blake3', ['a', 'b', 'c']);
  ```

  `@okikio/utils/hash/<family>/pool` replaces `@okikio/utils/hash/<family>/shared` in the same way. The other subpaths
  do not change. Inside the package, each family's files now sit in one folder (`blake/mod.ts`, `blake/wasm.ts`,
  `blake/pool.ts`, and so on), and the Rust source of the WebAssembly modules is in `packages/hash/rust/`. The module
  bytes are unchanged.
- Publish the first test release on npm and JSR.
- [5fe9b4f](https://github.com/okikio/utils/commit/5fe9b4f08e2b559de1f31799ce2e79d76e2781d9) Add `@okikio/hash/<family>/shared`: a pool of workers, built on `@okikio/worker/thread`, that hashes many inputs in parallel. `open(ctx, { workers })` starts the pool, and `many(ctx, name, inputs, options)` returns one digest per input, in order. A batch crosses to a worker as one buffer plus offsets, and inputs that are all views of one `SharedArrayBuffer` are not copied. `hash()` splits one BLAKE3 input of 1 MiB or more into subtrees across the workers and merges their chaining values, with the same digest as one pass.

  Short outputs (up to 64 bytes) from the family entry points are now views into a shared 8 KiB slab, as Node.js `Buffer` pools do. Deno allocates every typed array off the JavaScript heap, for about 800 ns; a 64-byte SHA-256 call there drops from 1.8 to 0.55 µs. Copy such an output with `slice()` before transferring its buffer. The pure JavaScript CRC-32 now uses slicing-by-8 and runs 50 to 80 times faster.
- [99ab878](https://github.com/okikio/utils/commit/99ab878fa94bb5bb4d54d6089291fa5b747c8d3e) Public names now say what they do, and type names follow one rule: a type inferred from a schema ends in `Type`, and
  an interface for behavior or options uses the plain noun. There are no aliases. Change each call site as listed.

  | Package | Before | After |
  | --- | --- | --- |
  | env | `env.env` | `env.ambient` |
  | result | `result.getOr`, `result.getOrElse` | `result.unwrapOr`, `result.unwrapOrElse` |
  | scheduler | `mapPooledOrdered`, `mapPooledUnordered`, `runBoundedQueue` | `mapOrdered`, `mapUnordered`, `each` |
  | scheduler | `QueueRef` | `QueueReference` |
  | http | `request.DefaultRequestParsingLimits` | `request.DefaultLimits` |
  | http | `response.statusAny` | `response.anyStatus` |
  | query | `expression.inspectExpression` | `expression.inspect` (the root keeps `inspectExpression`) |
  | server | `http.compareRouteSpecificity` | `http.comparePaths` |
  | server | `client.ClientResponseError` | `client.ProtocolError` |
  | server | `CreateOptionsType` | `CreateOptions` |
  | workflow | `ClientType`, `ActivityRefType`, `ControlOptions` | `Client`, `ActivityItemReference`, `ControlOptionsType` |
  | storage | `StoreType` | `Store` |
  | storage | `Inspection`, `InspectionOptions`, `InspectedRun`, `InspectedAttempts`, `InspectedWaits`, `InspectedProgress`, `InspectedHistory`, `InspectedQueue`, `InspectedHosts` | the same names with `Type` |
  | worker | `SupervisorType`, `GenerationType`, `UnavailableError` | `Supervisor`, `Generation`, `RefusedError` |
  | input | `WalkOptionsType`, `SelectOptionsType`, `AttemptOptionsType`, `MappingOptionsType`, `EditOptionsType` | the same names without `Type` |
  | collection | `StringifyOptionsType` | `StringifyOptions` |
  | schema | `RecursionOptionsType` | `RecursionOptions` |
  | hash | `HasherType`, `SignerType` | `Hasher`, `Signer` |

  `@okikio/utils` re-exports each package, so the same renames apply to its subpaths.

  ```ts
  import * as result from '@okikio/result';
  import { mapOrdered } from '@okikio/scheduler/concurrency';

  const value = result.unwrapOr(result.fail('missing'), 'default');
  for await (const length of mapOrdered({ items: ['a', 'bb'], map: async (text) => text.length, concurrency: 2 })) {
      console.log(value, length);
  }
  ```
- Updated dependencies: @okikio/context (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/streams (npm)@0.0.1-beta, @okikio/worker (npm)@0.0.1-beta

## Internal milestone 0.1.0 — 2026-11-07

### Minor changes

- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Add asynchronous, synchronous and incremental digests, bounded stream hashing, HMAC signing and verification,
  strict digest encodings, secure random IDs and UUIDs. Keep optional SHA-3, BLAKE and checksum algorithms in focused
  subpaths. Stream callers choose cancellation and byte limits; checksums detect accidental corruption and do not
  authenticate data. Applications still own trusted expected digests and key lifetimes.

### Patch changes

- Updated dependencies: @okikio/streams@0.1.0
