/** Serve the same one-number protocol in a Node or Web Worker. @module */
import * as schema from '@okikio/schema';
import * as thread from '@okikio/worker/thread';
import * as node from '@okikio/runtime/node/worker';

const serve = typeof globalThis.postMessage === 'function' ? thread.serve : node.serve;
serve({
	protocol: thread.protocol({ request: schema.number(), response: schema.number() }),
	run(value) {
		return value * 2;
	},
});
