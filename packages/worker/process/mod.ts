/**
 * Own subprocess termination and bounded output with one lifecycle contract across Deno and Node. A raw spawn plus scattered listeners can leave descendants alive or report success before output collection settles.
 *
 * Capture bounded output for short commands, stream it for long commands, and use the process channel for correlated activity protocols. Select the Node adapter for Node hosts. Direct-child ownership and POSIX process-group ownership have different guarantees; an exited leader can leave descendants alive. wait() owns output failures while disposal joins termination without repeating a handled capture failure. Callers still own executable trust and runtime permissions.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as process from '@okikio/worker/process';
 * import * as deno from '@okikio/runtime/deno/process';
 * await using ctx = context.create({ id: 'tool-output' });
 * const exit = await process.exec(ctx, deno.create(), {
 *   command: Deno.execPath(), arguments: ['eval', 'console.log("ready")'],
 *   stdout: { type: 'capture', maximumBytes: 1024 }, stderr: { type: 'discard' },
 * });
 * console.log(new TextDecoder().decode(exit.stdout).trim());
 * ```
 *
 * @module
 */
import { EventBus } from '@okikio/observables/events';
import { observe } from '@okikio/telemetry/observe';
import * as contextCore from '@okikio/context';
import type { Context } from '@okikio/context';
import { AsyncDisposableStack, asyncDispose } from '@okikio/dispose';

import type {
	Adapter,
	ExecOptionsType,
	OutputModeType,
	OwnedProcess,
	ProcessEventType,
	ProcessExitType,
	SignalType,
	Spawned,
	SpawnOptionsType,
	StartOptionsType,
	StdioType,
	TreeModeType,
} from './types.ts';

/** Requested process-tree ownership mode is not implemented by the selected adapter. */
export class UnsupportedTreeModeError extends Error {
	/** Requested process ownership mode that the selected adapter does not support. */
	readonly tree: TreeModeType;

	/** Identify the requested ownership guarantee that this adapter cannot supply. */
	constructor(tree: TreeModeType) {
		super(`Process tree mode ${JSON.stringify(tree)} is not implemented by the selected runtime adapter.`);
		this.name = 'UnsupportedTreeModeError';
		this.tree = tree;
	}
}

/** Captured child output exceeded its configured byte limit. */
export class OutputLimitError extends Error {
	/** Async observation or data stream owned under this contract. */
	readonly stream: 'stdout' | 'stderr';
	/** Maximum byte budget admitted or retained by this operation. */
	readonly maximumBytes: number;

	/** Retain the output stream and byte limit that caused capture to stop. */
	constructor(stream: 'stdout' | 'stderr', maximumBytes: number) {
		super(`Child ${stream} exceeded its ${maximumBytes}-byte capture limit.`);
		this.name = 'OutputLimitError';
		this.stream = stream;
		this.maximumBytes = maximumBytes;
	}
}

/** Child process did not stop within the graceful and forced shutdown periods. */
export class ProcessStopTimeoutError extends Error {
	/** Native process identifier; it is not a durable activity identity. */
	readonly pid: number;

	/** Identify the child whose termination could not be confirmed within policy. */
	constructor(pid: number) {
		super(`Child process ${pid} did not stop within its shutdown policy.`);
		this.name = 'ProcessStopTimeoutError';
		this.pid = pid;
	}
}

/** Process settings resolved before the runtime adapter is allowed to spawn. */
interface ResolvedStartOptions {
	/** Process-tree ownership guarantee the selected adapter must implement. */
	readonly tree: TreeModeType;
	/** Standard-input ownership translated to the adapter after public `null` semantics are resolved. */
	readonly stdin: 'inherit' | 'null' | 'piped';
	/** Standard-output ownership policy retained by the generic process owner. */
	readonly stdout: OutputModeType;
	/** Standard-error ownership policy retained by the generic process owner. */
	readonly stderr: OutputModeType;
}

/** Generic lifecycle owner for one process after a runtime adapter has spawned it. */
class Runtime {
	readonly #ctx: Context;
	readonly #adapter: Adapter;
	readonly #options: StartOptionsType;
	readonly #resolved: ResolvedStartOptions;
	readonly #child: Spawned;
	readonly #events = new EventBus<ProcessEventType>();
	readonly #captured: { stdout?: Uint8Array; stderr?: Uint8Array } = {};
	/** Joined capture and sink operations. Streams handed to callers do not enter this list. */
	readonly #outputPumps: Promise<void>[] = [];
	/** The adapter owns a process group rather than only its leader, so leader exit alone cannot finish shutdown. */
	readonly #ownsTree: boolean;
	#streamStdout: ReadableStream<Uint8Array> | undefined;
	#streamStderr: ReadableStream<Uint8Array> | undefined;
	#outputFailure: unknown;
	/** A pump may reject with undefined, so the error value alone cannot mark failure. */
	#hasOutputFailure = false;
	#stopPromise: Promise<void> | undefined;
	#exitPromise: Promise<ProcessExitType> | undefined;
	#terminal = false;
	/** Complete termination and local teardown, published before lifecycle observers can reenter. */
	#disposal: Promise<void> | undefined;
	readonly process: OwnedProcess;

	/** Parent cancellation requests process shutdown but does not synchronously throw into the signal handler. */
	readonly #abort = (): void => void this.#stop(this.#ctx.signal.reason).catch(() => {});

	constructor(
		ctx: Context,
		adapter: Adapter,
		options: StartOptionsType,
		resolved: ResolvedStartOptions,
		child: Spawned,
	) {
		this.#ctx = ctx;
		this.#adapter = adapter;
		this.#options = options;
		this.#resolved = resolved;
		this.#child = child;
		this.#ownsTree = resolved.tree !== 'direct-child';
		this.#events.emit(Object.freeze({ type: 'started', pid: child.pid }));
		this.#prepareOutput();

		this.process = Object.freeze({
			pid: child.pid,
			tree: resolved.tree,
			...(resolved.stdin === 'piped' ? { stdin: requireWritable(child) } : {}),
			...(this.#streamStdout === undefined ? {} : { stdout: this.#streamStdout }),
			...(this.#streamStderr === undefined ? {} : { stderr: this.#streamStderr }),
			events: observe(this.#events.events),
			wait: () => this.#wait(),
			signal: (signal: SignalType) => void this.#send(signal),
			stop: (reason?: unknown) => this.#stop(reason),
			joinTree: (timeoutMs: number) => this.#joinTree(timeoutMs),
			[asyncDispose]: () => this.#dispose(),
		});

		ctx.signal.addEventListener('abort', this.#abort, { once: true });
		if (ctx.signal.aborted) this.#abort();
	}

	/** Attach streaming outputs directly and start owned capture or sink pumps. */
	#prepareOutput(): void {
		if (this.#resolved.stdout.type === 'stream') this.#streamStdout = requireReadable(this.#child, 'stdout');
		else if (this.#resolved.stdout.type === 'capture' || this.#resolved.stdout.type === 'sink') {
			this.#pumpOutput(requireReadable(this.#child, 'stdout'), this.#resolved.stdout, 'stdout');
		}

		if (this.#resolved.stderr.type === 'stream') this.#streamStderr = requireReadable(this.#child, 'stderr');
		else if (this.#resolved.stderr.type === 'capture' || this.#resolved.stderr.type === 'sink') {
			this.#pumpOutput(requireReadable(this.#child, 'stderr'), this.#resolved.stderr, 'stderr');
		}
	}

	/** Own one capture or sink pump and retain its failure for terminal `wait()` settlement. */
	#pumpOutput(
		stream: ReadableStream<Uint8Array>,
		mode: Extract<OutputModeType, Readonly<{ readonly type: 'capture' | 'sink' }>>,
		name: 'stdout' | 'stderr',
	): void {
		this.#outputPumps.push(
			this.#ownOutput(stream, mode, name).then((value) => {
				if (value !== undefined) this.#captured[name] = value;
			}).catch((error) => {
				this.#outputFailure = error;
				this.#hasOutputFailure = true;
			}),
		);
	}

	/** Memoize terminal process status and join every owned output pump before returning it. */
	#wait(): Promise<ProcessExitType> {
		this.#exitPromise ??= this.#completeExit();
		return this.#exitPromise;
	}

	/** Convert adapter status plus bounded captures into the stable public exit contract. */
	async #completeExit(): Promise<ProcessExitType> {
		const status = await this.#child.status;
		this.#terminal = true;
		this.#ctx.signal.removeEventListener('abort', this.#abort);
		await Promise.all(this.#outputPumps);
		if (this.#hasOutputFailure) throw this.#outputFailure;
		const exit = Object.freeze(
			{
				code: status.code,
				success: status.success,
				...(status.signal === undefined ? {} : { signal: status.signal }),
				...(this.#captured.stdout === undefined ? {} : { stdout: this.#captured.stdout }),
				...(this.#captured.stderr === undefined ? {} : { stderr: this.#captured.stderr }),
			} satisfies ProcessExitType,
		);
		this.#events.emit(Object.freeze({
			type: 'exited',
			code: status.code,
			success: status.success,
			...(status.signal === undefined ? {} : { signal: status.signal }),
		}));
		return exit;
	}

	/**
	 * Wait without signalling until the leader has exited and the owned group has no live member. A direct child has
	 * no group to probe, and an adapter without a probe cannot prove absence, so both reject.
	 */
	async #joinTree(timeoutMs: number): Promise<boolean> {
		if (!this.#ownsTree || this.#child.treeAlive === undefined) throw new UnsupportedTreeModeError(this.#resolved.tree);
		if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
			throw new RangeError('joinTree timeout must be finite and non-negative.');
		}
		const start = performance.now();
		if (!await contextCore.settles(this.#child.status, timeoutMs)) return false;
		return await treeSettlesWithin(this.#child.treeAlive, timeoutMs - (performance.now() - start));
	}

	/** Join termination and owned output without repeating wait()'s capture failure during cleanup. */
	async #settled(): Promise<void> {
		await this.#child.status;
		this.#terminal = true;
		this.#ctx.signal.removeEventListener('abort', this.#abort);
		await Promise.all(this.#outputPumps);
	}

	/** A denied signal proves nothing about liveness; only adapter status can confirm natural exit. */
	async #sendForStop(signal: SignalType, timeoutMs: number): Promise<boolean> {
		try {
			return this.#send(signal);
		} catch (error) {
			if (this.#ownsTree) {
				if (this.#child.treeAlive === undefined) throw error;
				// A denied signal or a reaped leader alone does not prove group absence.
				const [rootSettled, treeSettled] = await Promise.all([
					contextCore.settles(this.#settled(), timeoutMs),
					treeSettlesWithin(this.#child.treeAlive, timeoutMs),
				]);
				if (!rootSettled || !treeSettled) throw error;
				return false;
			}
			if (!await contextCore.settles(this.#child.status, timeoutMs)) throw error;
			await this.#settled();
			return false;
		}
	}

	/** Send one signal without treating root settlement as proof that an owned process group is empty. */
	#send(signal: SignalType): boolean {
		if (this.#terminal && !this.#ownsTree) return false;
		try {
			this.#child.kill(signal);
		} catch (error) {
			if (this.#child.isGone(error)) return false;
			throw error;
		}
		this.#events.emit(Object.freeze({ type: 'signal', signal }));
		return true;
	}

	/** Memoize graceful-to-forced shutdown so every owner observes one escalation sequence. */
	#stop(reason?: unknown): Promise<void> {
		if (this.#stopPromise !== undefined) return this.#stopPromise;
		const completion = Promise.withResolvers<void>();
		this.#stopPromise = completion.promise;
		void this.#stopProcess(reason).then(completion.resolve, completion.reject);
		return completion.promise;
	}

	/** Apply direct-child or process-group shutdown semantics after the first stop request. */
	async #stopProcess(reason: unknown): Promise<void> {
		if (this.#terminal && !this.#ownsTree) {
			await this.#settled();
			return;
		}
		this.#events.emit(Object.freeze({ type: 'stopping', ...(reason === undefined ? {} : { reason }) }));
		const shutdown = this.#options.shutdown ?? {};
		const gracefulSignal = shutdown.signal ?? this.#adapter.signal;
		const forceSignal = shutdown.forceSignal ?? this.#adapter.forceSignal;
		const graceMs = shutdown.graceMs ?? 10_000;
		const forceMs = shutdown.forceMs ?? 5_000;
		const graceful = await this.#sendForStop(gracefulSignal, graceMs + forceMs);

		if (!this.#ownsTree) {
			await this.#stopDirectChild(graceful, forceSignal, graceMs, forceMs);
			return;
		}
		await this.#stopOwnedTree(graceful, forceSignal, graceMs, forceMs);
	}

	/** Stop a direct child once the root process itself reaches terminal status. */
	async #stopDirectChild(graceful: boolean, forceSignal: SignalType, graceMs: number, forceMs: number): Promise<void> {
		if (!graceful) {
			await this.#settled();
			return;
		}
		if (await contextCore.settles(this.#settled(), graceMs)) return;
		this.#events.emit(Object.freeze({ type: 'forced' }));
		await this.#sendForStop(forceSignal, forceMs);
		if (!await contextCore.settles(this.#settled(), forceMs)) throw new ProcessStopTimeoutError(this.#child.pid);
	}

	/** Stop an owned process group without confusing leader exit with group exit. */
	async #stopOwnedTree(graceful: boolean, forceSignal: SignalType, graceMs: number, forceMs: number): Promise<void> {
		// The group can outlive its leader. A liveness probe can end the grace
		// period early; without one, conservatively wait the full grace interval.
		if (!graceful && this.#child.treeAlive?.() === false) {
			await this.#settled();
			return;
		}
		if (this.#child.treeAlive !== undefined && await treeSettlesWithin(this.#child.treeAlive, graceMs)) {
			await this.#settled();
			return;
		}
		if (this.#child.treeAlive === undefined) await waitFor(graceMs);

		this.#events.emit(Object.freeze({ type: 'forced' }));
		await this.#sendForStop(forceSignal, forceMs);
		if (this.#child.treeAlive !== undefined && !await treeSettlesWithin(this.#child.treeAlive, forceMs)) {
			throw new ProcessStopTimeoutError(this.#child.pid);
		}
		await this.#settled();
	}

	/** Repeated disposal joins the same complete release, including a retained stop failure. */
	#dispose(): Promise<void> {
		if (this.#disposal !== undefined) return this.#disposal;
		const completion = Promise.withResolvers<void>();
		this.#disposal = completion.promise;
		void this.#release().then(completion.resolve, completion.reject);
		return completion.promise;
	}

	/** Stop the child before releasing local listeners; all cleanup runs even when another step fails. */
	async #release(): Promise<void> {
		await using resources = new AsyncDisposableStack();
		resources.use(this.#events);
		resources.defer(() => this.#ctx.signal.removeEventListener('abort', this.#abort));
		await this.#stop('Process handle was disposed.');
	}

	/**
	 * Drain one owned child-output stream according to its configured mode.
	 *
	 * Captured output remains bounded. Exceeding the bound initiates process
	 * shutdown before surfacing the output-limit failure to the owner.
	 */
	async #ownOutput(
		stream: ReadableStream<Uint8Array>,
		mode: Extract<OutputModeType, Readonly<{ readonly type: 'capture' | 'sink' }>>,
		name: 'stdout' | 'stderr',
	): Promise<Uint8Array | undefined> {
		if (mode.type === 'sink') {
			await stream.pipeTo(mode.write, { preventClose: true });
			return undefined;
		}
		const reader = stream.getReader();
		const chunks: Uint8Array[] = [];
		let total = 0;
		try {
			while (true) {
				const next = await reader.read();
				if (next.done) break;
				total += next.value.byteLength;
				if (total > mode.maximumBytes) {
					this.#events.emit(Object.freeze({ type: 'output-limit', stream: name, maximumBytes: mode.maximumBytes }));
					void this.#stop(new OutputLimitError(name, mode.maximumBytes)).catch(() => {});
					throw new OutputLimitError(name, mode.maximumBytes);
				}
				chunks.push(next.value);
			}
			return concat(chunks, total);
		} finally {
			reader.releaseLock();
		}
	}
}

/** Resolve and validate public process policy before a runtime adapter acquires resources. */
function resolveStart(adapter: Adapter, options: StartOptionsType): ResolvedStartOptions {
	if (options.command.trim().length === 0) throw new TypeError('Process command must not be empty.');
	const tree = options.tree ?? 'direct-child';
	if (!adapter.trees.includes(tree)) throw new UnsupportedTreeModeError(tree);
	const stdin = options.stdin ?? 'null';
	const stdout = options.stdout ?? { type: 'inherit' };
	const stderr = options.stderr ?? { type: 'inherit' };
	validateOutputMode(stdout, 'stdout');
	validateOutputMode(stderr, 'stderr');
	validateShutdown(options.shutdown);
	return Object.freeze({ tree, stdin, stdout, stderr });
}

/** Translate resolved generic ownership policy into the adapter's spawn contract. */
function spawnOptions(options: StartOptionsType, resolved: ResolvedStartOptions): SpawnOptionsType {
	return Object.freeze({
		command: options.command,
		arguments: Object.freeze([...(options.arguments ?? [])]),
		...(options.cwd === undefined ? {} : { cwd: options.cwd }),
		...(options.env === undefined ? {} : { env: Object.freeze({ ...options.env }) }),
		clearEnv: options.clearEnv ?? false,
		stdin: resolved.stdin === 'null' ? 'discard' : resolved.stdin,
		stdout: spawnMode(resolved.stdout),
		stderr: spawnMode(resolved.stderr),
		tree: resolved.tree,
	});
}

/**
 * Starts one child through an explicit runtime adapter.
 *
 * The adapter finishes once the process has spawned. From that point the returned
 * handle owns output pumps, parent cancellation, graceful shutdown, forced
 * escalation, and final disposal. Keeping those rules here means a Node process
 * and a Deno process present the same lifecycle to higher-level libraries.
 *
 * @example
 * ```ts
 * import nodeProcess from 'node:process';
 * import * as context from '@okikio/context';
 * import * as process from '@okikio/worker/process';
 * import * as node from '@okikio/runtime/node/process';
 *
 * await using ctx = context.create({ id: 'version-check' });
 * await using child = await process.start(ctx, node.create(), {
 *   command: nodeProcess.execPath,
 *   arguments: ['--version'],
 *   stdout: { type: 'capture', maximumBytes: 4096 },
 * });
 * const exit = await child.wait();
 * console.log(exit.success);
 * ```
 */
export async function start(ctx: Context, adapter: Adapter, options: StartOptionsType): Promise<OwnedProcess> {
	contextCore.check(ctx);
	const resolved = resolveStart(adapter, options);
	const child = await adapter.spawn(spawnOptions(options, resolved));
	return new Runtime(ctx, adapter, options, resolved, child).process;
}

/** Runs one finite process and returns its terminal status and captured output. */
export async function exec(ctx: Context, adapter: Adapter, options: ExecOptionsType): Promise<ProcessExitType> {
	await using child = await start(ctx, adapter, options);
	if (options.input !== undefined) {
		if (child.stdin === undefined) throw new TypeError('Process input requires stdin: "piped".');
		const writer = child.stdin.getWriter();
		try {
			const bytes = typeof options.input === 'string' ? new TextEncoder().encode(options.input) : options.input;
			await writer.write(bytes);
			await writer.close();
		} finally {
			writer.releaseLock();
		}
	}
	return await child.wait();
}

/** Maps the public output policy to the stdio primitive requested from an adapter. */
function spawnMode(mode: OutputModeType): StdioType {
	if (mode.type === 'inherit') return 'inherit';
	if (mode.type === 'discard') return 'discard';
	return 'piped';
}

/** Rejects invalid capture limits before the runtime adapter starts a process. */
function validateOutputMode(mode: OutputModeType, name: string): void {
	if (mode.type === 'capture' && (!Number.isSafeInteger(mode.maximumBytes) || mode.maximumBytes < 1)) {
		throw new TypeError(`${name} capture maximumBytes must be a positive safe integer.`);
	}
}

/** Rejects timer values that cannot be represented safely by the host timer APIs. */
function validateShutdown(value: StartOptionsType['shutdown']): void {
	if (value === undefined) return;
	for (const [name, milliseconds] of [['graceMs', value.graceMs], ['forceMs', value.forceMs]] as const) {
		if (milliseconds !== undefined && (!Number.isSafeInteger(milliseconds) || milliseconds < 0)) {
			throw new TypeError(`${name} must be a non-negative safe integer.`);
		}
	}
}

/** Returns the requested piped child stream or reports an adapter contract violation. */
function requireReadable(child: Spawned, name: 'stdout' | 'stderr'): ReadableStream<Uint8Array> {
	const stream = child[name];
	if (stream === undefined) throw new TypeError(`Process adapter did not provide piped ${name}.`);
	return stream;
}

/** Returns the requested piped stdin or reports an adapter contract violation. */
function requireWritable(child: Spawned): WritableStream<Uint8Array> {
	if (child.stdin === undefined) throw new TypeError('Process adapter did not provide piped stdin.');
	return child.stdin;
}

/**
 * Probe the owned process group for one elapsed shutdown period. A monotonic
 * deadline prevents wall-clock corrections from shortening or extending grace.
 */
async function treeSettlesWithin(alive: () => boolean, milliseconds: number): Promise<boolean> {
	if (!alive()) return true;
	const deadline = performance.now() + Math.max(0, milliseconds);
	while (performance.now() < deadline) {
		await waitFor(Math.min(20, Math.max(1, deadline - performance.now())));
		if (!alive()) return true;
	}
	return !alive();
}

/** Wait for a shutdown interval without connecting it to caller cancellation. */
function waitFor(milliseconds: number): Promise<void> {
	if (milliseconds <= 0) return Promise.resolve();
	return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Concatenates already-bounded output chunks into the terminal capture buffer. */
function concat(chunks: readonly Uint8Array[], total: number): Uint8Array {
	const output = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		output.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return output;
}

export type {
	Adapter,
	ExecOptionsType,
	OutputModeType,
	OwnedProcess,
	Process,
	ProcessEventType,
	ProcessExitType,
	ShutdownPolicyType,
	SignalType,
	Spawned,
	SpawnOptionsType,
	StartOptionsType,
	StatusType,
	StdioType,
	TreeModeType,
} from './types.ts';
