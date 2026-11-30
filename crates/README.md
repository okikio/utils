# Contract crates

Rust readers and writers for the contracts that `@okikio/schema/contract` exports.

| Crate | Purpose |
| --- | --- |
| `contract` (`okikio-contract`) | Runtime: `Extra`, `Open`, `Absent`, `Nullable`, the named rules, `parse`/`read`/`write` and the conformance cases |
| `contract-gen` (`okikio-contract-gen`) | Generator: reads a bundle, checks every digest, writes one Rust module per contract |
| `effect` (`okikio-effect`) | Rust producers: the effect envelope, meter reading and session types from `contracts/`, JSON frames to a host, and the named outbox statements |

The generator runs as a repository task, not in `build.rs`, and its output is committed. A crate that uses the types
builds with plain `cargo build`, with no JavaScript runtime and no network:

```text
deno …/export.ts            okikio-contract-gen              rustfmt
TypeScript contracts ──► contracts/** (bundle) ──► src/generated.rs ──► committed
```

Each generated module has a conformance test that runs every shared case of its contract, plus the derived cases of a
newer writer (an unknown field and an unknown open enum value). The named rules run the cases in
`packages/schema/contract/fixtures/rules.json`, the same cases the TypeScript rules run.

The generator refuses what a Rust reader cannot check: a `typescript` profile, an opaque place, an unknown keyword, or
`pattern` and `format` without a named rule.

`mise run contracts` exports `contracts/` and regenerates `effect/src/generated.rs`. A test in `effect` fails when the
committed types differ from `contracts/`.

The `postgres` feature of `effect` returns only the guard and insert statements of the outbox, as SQL text and
text parameters, with no driver. The other checks of the TypeScript `append` stay with the caller: the policy, the
count and byte limits, and the comparison of a repeated key. See the module docs in `effect/src/outbox.rs`.

`mise run test:crates` checks formatting, runs Clippy with warnings denied and runs the tests. The CI `rust` lane runs
it when `Cargo.toml`, `Cargo.lock`, `crates/`, `contracts/`, the outbox statements or the shared rule cases change.

The sample bundle in `contract-gen/tests/sample/` comes from `sample.ts`. To refresh it:

```sh
deno run -A crates/contract-gen/tests/sample/sample.ts
cargo run -p okikio-contract-gen -- crates/contract-gen/tests/sample/bundle - | rustfmt --edition 2024 > crates/contract-gen/tests/sample/generated.rs
```
