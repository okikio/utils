/** Send typed requests over one SharedWorker connection in a browser. @module */
import type { Context } from '@okikio/context';
import * as worker from '@okikio/worker/thread';
import type {
	RawWorker,
	RawWorkerScope,
	WorkerFactoryOptions,
	WorkerHandle,
	WorkerMessageEvent,
	WorkerOpenOptions,
	WorkerServeOptions,
	WorkerServer,
	WorkerTransferable,
} from '@okikio/worker/thread';

/** Message port owned by one client, even when several clients share the same worker. */
export interface SharedPort {
	/** Listen for a protocol message or deserialization error from this connection. */
	addEventListener(type: 'message' | 'messageerror', listener: (event: WorkerMessageEvent) => void): void;
	/** Remove a previously attached listener from this connection. */
	removeEventListener(type: 'message' | 'messageerror', listener: (event: WorkerMessageEvent) => void): void;
	/** Send a message without moving ownership of its data. */
	postMessage(message: unknown): void;
	/** Send a message and pass the transfer list expected by a native message port. */
	postMessage(message: unknown, transfers: WorkerTransferable[]): void;
	/** Start receiving the port's queued messages after installing its listeners. */
	start(): void;
	/** Close this client connection. */
	close(): void;
}

/** Supply a native or application-owned connection without depending on a host global. */
export interface SharedConnection extends Pick<EventTarget, 'addEventListener' | 'removeEventListener'> {
	/** This connection holds only its own port. */
	readonly port: SharedPort;
}

/** Open a browser connection with a replaceable constructor. */
export interface Options<Request, Response, Notice, CallRequest, CallResponse>
	extends Omit<WorkerOpenOptions<Request, Response, Notice, CallRequest, CallResponse>, 'create'> {
	/** Create a connection in the selected browser or test fixture. Defaults to the native SharedWorker. */
	readonly connect?: (script: URL, options: WorkerFactoryOptions) => SharedConnection;
}

/** Resolve the host constructor when opening the connection, after the caller can supply a replacement. */
function native(script: URL, options: WorkerFactoryOptions): SharedConnection {
	const { SharedWorker } = globalThis as typeof globalThis & {
		readonly SharedWorker?: new (script: URL, options: WorkerFactoryOptions) => SharedConnection;
	};
	if (typeof SharedWorker !== 'function') throw new TypeError('This host requires a SharedWorker connection factory.');
	return new SharedWorker(script, options);
}

/** Preserve the public read-only transfer list and give the host its own array. */
function send(port: SharedPort, message: unknown, transfers?: readonly WorkerTransferable[]): void {
	if (transfers?.length) port.postMessage(message, [...transfers]);
	else port.postMessage(message);
}

/** Translate Worker-level errors and port messages. Closing this endpoint never retires the shared worker. */
function client(connection: SharedConnection): RawWorker {
	const { port } = connection;
	const events = port as SharedPort & EventTarget;
	port.start();
	return {
		postMessage: (message, transfers) => send(port, message, transfers),
		terminate: () => port.close(),
		addEventListener(type, listener) {
			(type === 'error' ? connection : events).addEventListener(type, listener as EventListener);
		},
		removeEventListener(type, listener) {
			(type === 'error' ? connection : events).removeEventListener(type, listener as EventListener);
		},
	};
}

/**
 * Open one typed connection to a shared browser worker. Its context owns the port.
 * Closing this handle releases that port so other clients can keep using the worker.
 *
 * @example Connect a UI session to a named module worker
 * ```ts
 * const handle = shared.open(session, {
 *   module: new URL('./indexer.js', import.meta.url),
 *   name: 'search-index',
 *   protocol,
 * });
 * await handle.request(session, request, { id: 'search-42' });
 * ```
 */
export function open<Request, Response, Notice = never, CallRequest = never, CallResponse = never>(
	ctx: Context,
	{ connect = native, ...options }: Options<Request, Response, Notice, CallRequest, CallResponse>,
): WorkerHandle<Request, Response> {
	return worker.open(ctx, { ...options, create: (script, config) => client(connect(script, config)) });
}

/**
 * Serve one connection from the worker's `connect` event. Call this once for
 * each accepted port. Keep shared application resources outside the individual
 * server's finalize callback so one client's shutdown leaves them available.
 */
export function serve<Request, Response, Notice = never, CallRequest = never, CallResponse = never>(
	port: SharedPort,
	options: Omit<WorkerServeOptions<Request, Response, Notice, CallRequest, CallResponse>, 'scope'>,
): WorkerServer {
	const scope: RawWorkerScope = {
		postMessage: (message, transfers) => send(port, message, transfers),
		addEventListener: (type, listener) => port.addEventListener(type, listener),
		removeEventListener: (type, listener) => port.removeEventListener(type, listener),
	};
	const server = worker.serve({ ...options, scope });
	port.start();
	void server.closed.finally(() => port.close()).catch(() => {});
	return server;
}
