/**
 * Send checked requests to a thread or subprocess and receive checked results.
 *
 * The caller owns the execution session and its cleanup. The protocol describes the data that crosses the
 * boundary; live closures and connections stay with their owners. Select thread or process explicitly, and
 * keep cancellation separate from proof that cleanup finished.
 *
 * @module
 */
/** Run work in a module Worker thread. */
export * as thread from './thread/mod.ts';
/** Run work in a child process. */
export * as process from './process/mod.ts';
/** The checked request and response protocol that threads and processes share. */
export * as protocol from './protocol.ts';

/** Byte streams across a Worker or process boundary. */
export * as stream from './stream/mod.ts';
