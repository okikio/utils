import type { Adapter, OutputModeType, Spawned, SpawnOptionsType, StartOptionsType, StdioType } from './types.ts';
import { UnsupportedTreeModeError } from './errors.ts';
import { type ResolvedStartOptions } from './core.ts';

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
export { concat, requireReadable, requireWritable, resolveStart, spawnOptions, treeSettlesWithin, waitFor };
