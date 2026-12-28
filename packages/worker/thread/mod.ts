/**
 * Call a standard Worker with validated, correlated requests instead of a hand-built postMessage listener. Correlation, reverse calls, cancellation and shutdown need distinct authority even when messages race.
 *
 * Call request for one message and automatic shutdown, or open a handle for repeated calls.
 * Save the second module beside the first. Start with request/result, then add notices for progress and reverse calls for host-owned policy. A notice is not completion. Transfer lists move ownership of transferable data; they do not move arbitrary resources. Pause is cooperative and requires handler checkpoints. Cancellation can stop waiting for a schema, but an external validator still owns its resources. The parent owns Worker shutdown; each request has its own cancellation and cleanup lifetime.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as worker from '@okikio/worker/thread';
 * import * as schema from '@okikio/schema';
 * await using ctx = context.create({ id: 'thread-owner' });
 * await using thread = worker.open(ctx, {
 *   module: new URL('./thread.ts', import.meta.url),
 *   protocol: worker.protocol({ request: schema.string(), response: schema.string() }),
 * });
 * console.log(await thread.request(ctx, 'hello'));
 * ```
 *
 * @module
 */
import * as protocolCore from '../protocol.ts';
import type { Context } from '@okikio/context';
import type { WorkerHandle, WorkerOpenOptions, WorkerProtocol, WorkerProtocolOptions } from './types.ts';
import { Handle } from './handle.ts';

export { serve } from './server.ts';
export { reply } from './values.ts';

/** Define one immutable validated Worker protocol. */
export function protocol<Request, Response, Notice = never, CallRequest = never, CallResponse = never>(
	input: WorkerProtocolOptions<Request, Response, Notice, CallRequest, CallResponse>,
): WorkerProtocol<Request, Response, Notice, CallRequest, CallResponse> {
	return protocolCore.define(input);
}

/**
 * Send one checked request and close its worker before returning or rejecting.
 * Use open instead when several requests should share one worker.
 */
export async function request<Request, Response, Notice = never, CallRequest = never, CallResponse = never>(
	ctx: Context,
	options: WorkerOpenOptions<Request, Response, Notice, CallRequest, CallResponse>,
	input: NoInfer<Request>,
	requestOptions?: import('./types.ts').WorkerRequestOptions,
): Promise<Response> {
	await using thread = open(ctx, options);
	// Await the reply inside the lifetime so disposal cannot race it.
	return await thread.request(ctx, input, requestOptions);
}

/**
 * Open one owned Worker with correlated, validated, abort-aware requests.
 *
 * The handle can observe non-terminal notices and answer Worker-to-parent calls
 * without settling the owning request. `pause()` and `resume()` only control the
 * Worker's next cooperative checkpoint. `stop()` first requests cooperative
 * shutdown and then terminates the Worker when the acknowledgement exceeds the
 * configured grace period.
 */
export function open<Request, Response, Notice = never, CallRequest = never, CallResponse = never>(
	ctx: Context,
	options: WorkerOpenOptions<Request, Response, Notice, CallRequest, CallResponse>,
): WorkerHandle<Request, Response> {
	return new Handle(ctx, options).handle;
}

export type * from './types.ts';

export { WorkerFailureError, WorkerFaultError, WorkerProtocolError, WorkerStoppedError } from './errors.ts';
