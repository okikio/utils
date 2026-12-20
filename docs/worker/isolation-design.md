# Propose an explicit isolation choice for worker programs

A caller should be able to move a CPU-heavy transform to a thread or run an
unreliable converter in a separate process without rewriting the operation.
The isolation choice should stay explicit at the launch site. The same
validated input and reply contract should travel across either boundary.

## The launch site we want to test

The following is a sketch. Names and options are design candidates.

```ts
const transform = {
  entry: new URL('./transform.worker.js', import.meta.url),
  protocol: Transform,
};

await using parallel = await open(owner, transform, {
  isolation: { type: 'thread', adapter: nodeThread },
});

await using separate = await open(owner, transform, {
  isolation: { type: 'process', adapter: nodeProcess, executable },
});

const result = await separate.request(request, { source: 'report.csv' });
```

Start with an ESM entry that a bundler can discover from a static relative URL.
Let the application choose the host adapter and the executable. A native thread
can load the module through the existing Worker protocol. For a process, a small
prepared bootstrap can open the module and serve the existing process channel
on standard input and output. Keep logs on standard error. The process backend
must report a permission or capability error if unavailable. A browser thread
does not provide an operating-system subprocess.

Specify three different receipts. Startup transfers the child to its owner.
Protocol readiness means the worker has loaded the requested operation and can
negotiate its version. Shutdown joins cleanup and the native exit. Do not turn
an uncertain reply after host loss into an automatic retry. Pool cold starts
only when the program's reuse contract permits it.

## Where Module Expressions could help

[TC39 Module Expressions](https://github.com/tc39/proposal-module-expressions),
formerly Module Blocks, are listed at [Stage 2](https://github.com/tc39/proposals#stage-2).
The proposal makes a module expression a candidate for carrying code across
realms. If runtimes add compatible worker hooks, it could let callers write
the entry inline while keeping imports explicit. The application would still
provide the worker host, permissions, validated input and shutdown policy.
For process launches, verify how the host can load the module and its dependency
graph across an OS boundary. Treat that transport as a separate design decision.

Before committing to an API, prototype file-based startup in Node, Deno and
Bun, and thread startup in a browser bundle with CSP enabled. Check emitted ESM
and package subpaths, denied permissions and unrecognized protocols, cleanup
after a startup failure, and bytes crossing the protocol. Measure cold
invocation, warm requests, and replacement time separately. The existing
[Node worker thread](https://nodejs.org/api/worker_threads.html) and
[Deno subprocess](https://docs.deno.com/api/deno/subprocess/) contracts set
different permission and transport boundaries.
