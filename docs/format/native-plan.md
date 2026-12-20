# Plan a portable CSS, HTML, and XML toolchain

A crawler downloads a stylesheet. It needs diagnostics and a list of imports before deciding which URLs to fetch.
A build tool may also need to lower modern CSS to a target set and serialize the result with a source map. A renderer
has a different job. It must compute which styles apply to each element. Give consumers separate imports for those
jobs so a crawler only loads the code it uses.

Utils currently provides CSS parsing and inspection through CSSTree, CSV, robots.txt, and sitemap parsing. Preserve
the existing CSS AST and diagnostic contract. Start native work with a new, focused stylesheet transform API and
prove that every binding runs the same Rust core on the same bytes.

## Select an engine for each job

| Job | Baseline and candidates | Decision evidence |
| --- | --- | --- |
| Parse and inspect CSS | Existing CSSTree. Prototype Lightning CSS for parsing, targets, transforms, minification, and output. | Compare recoverable problems, source offsets, URLs, output semantics and total package size. [Lightning CSS](https://lightningcss.dev/) |
| Compute styles | Prototype Stylo when the product needs cascade and computed values. Assess Blitz only when layout or rendered output is needed. | Compare inheritance, layers, specificity, pseudo-elements, font metrics and layout separately from transformation. [Stylo](https://github.com/servo/stylo) · [Blitz](https://github.com/DioxusLabs/blitz) |
| Build an HTML tree | Use html5ever for a standards-oriented parser with an explicit tree sink. Start with a byte-oriented selector or resource scan if a full tree is unnecessary. | Use html5lib fixtures for malformed markup, foreign content, tree recovery, fragment context, and UTF-8 location mapping. [html5ever](https://github.com/servo/html5ever) |
| Transform XML | Evaluate quick-xml's pull reader. Use the current sitemap parser as the comparison for sitemap inputs. | Prove namespace fidelity, incremental chunks, malformed encodings, entity policy, and limits on events or memory. [quick-xml](https://docs.rs/quick-xml/) |

For CSS end to end, sequence source loading and limits, parse, diagnostics and tree inspection, author-specified
resolution, transform, serialization, source maps and reparse checks. Leave fetching and file lookup with the host
resolver. An unresolved import should identify the requested resource and the originating position. Include import
cycles and byte limits in the resolver contract. Treat cascade and rendering as separately testable APIs.

## Use one core across the distribution targets

```mermaid
flowchart LR
    Bytes["UTF-8 source + explicit options"] --> Core["Rust format core"]
    Core --> Crate["Rust crate"]
    Core --> C["Stable C ABI for FFI"]
    Core --> Node["Node-API via NAPI-RS"]
    Core --> Wasm["Scalar and SIMD Wasm files"]
    Wasm --> Embedded["Opt-in compressed TypeScript loader"]
```

| Distribution | Contract to prove |
| --- | --- |
| Rust crate | Feature-gate each format, enable only its required dependencies, and return owned results or explicit borrowed ranges. Keep I/O out of the default core. |
| Wasm file | Provide an explicit URL or compiled module loader, including a scalar path. Test browser Worker, Deno, Node and Bun independently. |
| Embedded Wasm | Generate the optional compressed TypeScript payload from the same artifact and check byte equivalence after decoding. Measure bytes and cold initialization including decompression. |
| Node-API | Wrap the core with NAPI-RS and test actual platform packages. Move large jobs off the main JavaScript thread through an explicit async operation. [NAPI-RS](https://napi.rs/) |
| C ABI and FFI | Use an ABI revision, pointer plus length inputs, stable error codes, a matching release function, and an opaque handle when state is required. Make allocation ownership and panic behavior explicit. |

TypeScript and Rust fixtures should agree on bytes, diagnostics, options, limits and output. Use the existing
portable TypeScript implementation when the target disallows native or Wasm modules. Keep optional loaders at focused
subpaths, so importing CSS inspection does not fetch or compile Wasm. For FFI, verify library loading and an ownership
test that opens, transforms, releases results, and closes on each shipped OS and architecture.

## Measure before adding SIMD or shared memory

Keep text contiguous and record token ranges as offsets before choosing a tree layout. Profile time spent validating
UTF-8, scanning bytes, allocating parsed nodes, transforming, and printing. Separate parsing from binding copies.
Use scalar output as the oracle for SIMD. A SIMD experiment should remove a measured cost in scanning or validation.
Use Rust target features and artifacts with their own execution tests. Measure whole-document throughput and small
input latency separately. [Rust target features](https://doc.rust-lang.org/beta/rustc/platform-support/wasm32-unknown-unknown.html)

Use 1 KiB, 64 KiB, and multi-megabyte inputs, plus malformed real files and repeated imports. Compare cold loading,
warm parsing, memory high-water marks, compressed archive size, and installed-package weight. Test one worker and
several independent files before attempting shared-memory parsing. Browser Wasm threading depends on its hosting
policy and requires a separate deployment test. [Wasm shared memory](https://developer.mozilla.org/en-US/docs/WebAssembly/Guides/Understanding_the_text_format)

## First native check

A disposable Rust probe with Lightning CSS 1.0.0-alpha.72 and default features disabled transformed a 136-byte
stylesheet to 74 bytes. It retained its stylesheet import and image URL, merged equivalent rules, and reparsed the
output. This proves a native parse-transform-print path on one fixture. The same minimal Cargo configuration
failed to build for `wasm32-unknown-unknown` until the probe enabled the documented Web Crypto backend. The
release Wasm was 6.34 MB raw and 1.20 MB gzip before binding generation or postprocessing. The size and the
remaining browser runtime test make this an engine candidate for full transforms. Measure a smaller engine for
inspection-only imports. [Stylesheet API](https://docs.rs/lightningcss/latest/lightningcss/stylesheet/struct.StyleSheet.html) · [Wasm backend](https://docs.rs/getrandom/0.3.4/getrandom/#webassembly-support)

## Deliver in reviewable changes

1. Commit a CSS corpus and a repeatable baseline against the existing API. Include whitespace, comments, custom
   properties, nested rules, media queries, source locations, error recovery and cases whose visual meaning must stay
   the same after minifying. Publish dependence and artifact-size measurements beside throughput.
2. Add a small CSS transform crate and one Rust plus one JavaScript binding. Require a consumer test on the built
   artifacts and preserve the original CSS inspection entry point.
3. Add separate Wasm and embedded payloads, then Node-API and FFI, one distribution PR per boundary. Verify the same
   fixture and package installation on each claimed host.
4. Add HTML and XML only after their respective fixture and limits work is ready. Choose a cascade or layout engine
   after a real application needs computed style and the scope of a correctness comparison is clear.
