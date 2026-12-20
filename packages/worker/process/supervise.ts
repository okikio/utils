/** Start and replace one runtime-owned subprocess under a bounded restart policy. @module */
import type { Context } from '@okikio/context';
import * as supervisor from '../supervisor.ts';
import type { OptionsType, Supervisor } from '../supervisor.ts';
import { start } from './core.ts';
import type { Adapter, OutputModeType, StartOptionsType } from './types.ts';

/** Output handling that can be recreated for each child process. */
export type CommandOutput = Exclude<OutputModeType, { readonly type: 'stream' | 'sink' }>;

/** A command the supervisor can start again, with no caller-owned pipes to recreate. */
export interface Command extends Omit<StartOptionsType, 'stdin' | 'stdout' | 'stderr'> {
	/** Inherit standard input or discard it. The supervisor owns no request channel. */
	readonly stdin?: 'inherit' | 'null';
	/** Inherit, discard, or capture the child's standard output within a fixed limit. */
	readonly stdout?: CommandOutput;
	/** Inherit, discard, or capture the child's diagnostics within a fixed limit. */
	readonly stderr?: CommandOutput;
}

/** Ready, lifecycle observations, and joined shutdown for one supervised command. */
export type Supervised = Omit<Supervisor<never, never>, 'request'>;

/**
 * Start a child process and replace it when it exits, until the restart budget
 * runs out. Await `ready` to know a native child started. Its own readiness
 * protocol, durable state and retry policy belong to the application.
 *
 * Disposal stops the current child and joins its native ownership boundary
 * before returning. Select a process-group adapter mode to own descendants.
 * A replacement never starts if the owner cannot confirm cleanup.
 *
 * @example Keep one worker process running, with at most three replacements
 * ```ts
 * await using worker = process.supervise(ctx, adapter, {
 *   command: '/opt/app/worker',
 *   stdout: { type: 'inherit' },
 *   stderr: { type: 'inherit' },
 * }, { maximumRestarts: 3, backoff: 250 });
 * await worker.ready;
 * ```
 */
export function supervise(
	ctx: Context,
	adapter: Adapter,
	command: Command,
	policy: Pick<OptionsType, 'maximumRestarts' | 'backoff'>,
): Supervised {
	if (
		(command as StartOptionsType).stdin === 'piped' ||
		[command.stdout, command.stderr].some((output: OutputModeType | undefined) =>
			output?.type === 'stream' || output?.type === 'sink'
		)
	) throw new TypeError('A supervised command must use inherited, discarded, or captured output and no piped input.');
	const owner = supervisor.create<never, never>(ctx, async (_generation, signal) => {
		signal.throwIfAborted();
		const child = await start(ctx, adapter, command);
		let forced = false;
		const observation = child.events.subscribe((event) => {
			if (event.type === 'forced') forced = true;
		});
		const stop = async (reason: unknown) => {
			try {
				await child.stop(reason);
			} finally {
				try {
					await child[Symbol.asyncDispose]();
				} finally {
					observation[Symbol.dispose]();
				}
			}
		};
		const closed = child.wait().then(
			(exit) => ({ status: 'stopped' as const, forced, reason: exit }),
			async (error: unknown) => {
				// The output join can fail independently of process exit. Confirm
				// ownership release before consuming a restart attempt.
				try {
					await stop(error);
					return { status: 'stopped' as const, forced, reason: error };
				} catch (reason) {
					return { status: 'failed' as const, forced, reason };
				}
			},
		);
		return {
			closed,
			stop,
			request: () => Promise.reject(new TypeError('Use a process channel for requests.')),
		};
	}, { ...policy, maximumRequests: 1 });
	return {
		ready: owner.ready,
		closed: owner.closed,
		get status() {
			return owner.status;
		},
		events: owner.events,
		stop: owner.stop,
		[Symbol.asyncDispose]: owner[Symbol.asyncDispose],
	};
}
