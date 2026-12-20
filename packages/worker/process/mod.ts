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

export { OutputLimitError, ProcessStopTimeoutError, UnsupportedTreeModeError } from './errors.ts';
export { exec, start } from './core.ts';
export { supervise } from './supervise.ts';
export type { Command, CommandOutput, Supervised } from './supervise.ts';
