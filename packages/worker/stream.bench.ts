/** Native MessagePort round trips; compare validation/cleanup policy with raw stop-and-wait transport. @module */
import { bench, do_not_optimize, group } from 'mitata';
import * as context from '@okikio/context';
import * as stream from './stream/mod.ts';
import { run } from '@okikio/tools/bench/package';

async function consume(count: number, policy: stream.LimitsType): Promise<number> {
	await using owner = context.create({ id: 'stream-bench' });
	const { port1, port2 } = new MessageChannel();
	await using producer = stream.serve(owner, port1, async function* () {
		for (let index = 0; index < count; index++) yield new Uint8Array(1024).fill(index % 251);
	}, policy);
	await using receiver = stream.open(owner, port2, { ...policy, id: 'bytes', timeout: 10000 });
	let total = 0;
	let index = 0;
	for await (const bytes of receiver.readable) {
		index++;
		total += bytes.byteLength;
	}
	await producer.closed;
	return total;
}

/** Fixture baseline preserves one-credit pacing but deliberately lacks policy validation and joined source cleanup. */
async function native(count: number): Promise<number> {
	const { port1, port2 } = new MessageChannel();
	let index = 0;
	port1.addEventListener('message', () => {
		if (index === count) {
			port1.postMessage(null);
			port1.close();
		} else {
			const bytes = new Uint8Array(1024).fill(index++ % 251);
			port1.postMessage(bytes, [bytes.buffer]);
		}
	});
	port1.start();
	port2.start();
	let total = 0;
	try {
		while (true) {
			const next = new Promise<Uint8Array | null>((resolve) =>
				port2.addEventListener('message', (event) => resolve(event.data), { once: true })
			);
			port2.postMessage('pull');
			const bytes = await next;
			if (bytes === null) return total;
			total += bytes.byteLength;
		}
	} finally {
		port1.close();
		port2.close();
	}
}

const sizes = [16, 128];
group('dedicated MessagePort, one receive credit', () => {
	bench('validated versioned budgets and joined cleanup ($chunks x 1 KiB)', function* (state) {
		const count = state.get('chunks');
		const policy = { maximumChunkBytes: 1024, maximumChunks: count, maximumBytes: count * 1024 };
		yield async () => do_not_optimize(await consume(count, policy));
	}).args('chunks', sizes);
	bench('raw credit transport; no validation or cleanup receipt ($chunks x 1 KiB)', function* (state) {
		const chunks = state.get('chunks');
		yield async () => do_not_optimize(await native(chunks));
	}).args('chunks', sizes);
});
await run();
