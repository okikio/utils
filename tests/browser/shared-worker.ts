/** Check two independently owned browser connections to the same real worker. @module */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import * as context from '@okikio/context';
import * as shared from '@okikio/runtime/browser/shared-worker';
import * as schema from '@okikio/schema';
import * as worker from '@okikio/worker/thread';

const protocol = worker.protocol({ request: schema.number(), response: schema.number() });

/** The worker owns this example counter. Each port has its own protocol server. */
let total = 0;
if ('onconnect' in globalThis) {
	globalThis.addEventListener('connect', (event) => {
		const port = (event as MessageEvent).ports[0];
		if (!port) throw new Error('The connection has no message port.');
		shared.serve(port, { protocol, run: (amount) => total += amount });
	});
}

/** Closing the first client's handle must leave the second client and shared counter live. */
export async function verify(): Promise<string> {
	await using owner = context.create({ id: 'shared-worker-browser' });
	const script = new URL(import.meta.url);
	const name = 'utils-shared-worker-fixture-' + crypto.randomUUID();
	await using first = shared.open(owner, { module: script, name, protocol });
	let mode: string | undefined;
	await using second = shared.open(owner, {
		module: script,
		name,
		type: 'module',
		protocol,
		connect(url, options) {
			mode = options.type;
			return new SharedWorker(url, options);
		},
	});
	if (await first.request(owner, 2) !== 2) throw new Error('The first connection did not commit its request.');
	if (await second.request(owner, 3) !== 5) throw new Error('The two connections did not share their worker.');
	await first[Symbol.asyncDispose]();
	if (await second.request(owner, 4) !== 9 || mode !== 'module') {
		throw new Error('Closing one connection retired the other or changed its host options.');
	}
	return 'two shared worker connections preserve each other on close';
}
