/** Start the Node demonstration host and dispose its channel before joining process exit. */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { Context } from '@okikio/context';
import * as native from '@okikio/runtime/node/process';
import * as child from '@okikio/worker/process';
import * as channel from '@okikio/worker/process/channel';
import { host } from './protocol.ts';
import type { Response } from './protocol.ts';

/**
 * Start the planning host in a process of its own, and open a channel to it.
 *
 * The host receives no environment variables, so it cannot see the credentials of its parent. Disposing the result
 * closes the channel, and then waits until the process has ended.
 */
export async function open(ctx: Context) {
	await using setup = new AsyncDisposableStack();
	const handle = setup.use(
		await child.start(ctx, native.create(), {
			command: process.execPath,
			arguments: [fileURLToPath(new URL('./host.ts', import.meta.url))],
			clearEnv: true,
			stdin: 'piped',
			stdout: { type: 'stream' },
			stderr: { type: 'inherit' },
			shutdown: { graceMs: 1000, forceMs: 1000 },
		}),
	);
	if (handle.stdin === undefined || handle.stdout === undefined) throw new Error('The planning host needs both pipes.');
	const transport = setup.use(channel.open(ctx, { ...handle, stdin: handle.stdin, stdout: handle.stdout }, {
		protocol: host,
		maximumRequests: 12,
	}));
	const owned = setup.move();
	return { handle, transport, [Symbol.asyncDispose]: () => owned.disposeAsync() };
}

type Status = Extract<Response, { type: 'status' }>;

/** Wait for an observed host state. The delay limits status traffic and does not decide when to proceed. */
export async function waitFor(
	ctx: Context,
	transport: Awaited<ReturnType<typeof open>>['transport'],
	reached: (status: Status) => boolean,
): Promise<Status> {
	const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(6000)]);
	while (true) {
		signal.throwIfAborted();
		const status = await transport.request(ctx, { type: 'status' });
		if (status.type === 'status' && reached(status)) return status;
		await delay(10, undefined, { signal });
	}
}
