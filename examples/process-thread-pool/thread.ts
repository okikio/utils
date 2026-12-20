/** Calculate a packing plan on a native thread. Repeating this calculation has no external effects. */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import process from 'node:process';
import { threadId } from 'node:worker_threads';
import * as worker from '@okikio/runtime/node/worker';
import { planner } from './protocol.ts';

await using server = worker.serve({
	protocol: planner,
	run({ quantity }) {
		return { pid: process.pid, thread: threadId, boxes: Math.ceil(quantity / 2) };
	},
});
await server.closed;
