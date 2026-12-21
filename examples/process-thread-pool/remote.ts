/** Give a warm packing subprocess a loopback endpoint. The subprocess owns no durable state. */
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { Context } from '@okikio/context';
import * as codec from '@okikio/schema/codec';
import { open } from './client.ts';
import { planner } from './protocol.ts';
import type { Request } from './protocol.ts';

type Input = Extract<Request, { type: 'plan' }>['input'];

/** Ask for one pure calculation. The Activity worker still owns the claim and saves the reply. */
export async function request(url: string, input: Input, signal: AbortSignal) {
	const reply = await fetch(url, { method: 'POST', body: JSON.stringify(input), signal });
	if (!reply.ok) {
		await reply.body?.cancel();
		throw new Error(`Packing host returned HTTP ${reply.status}.`);
	}
	return await codec.read(planner.response, await reply.json());
}

/** This disposable endpoint accepts traffic only from the loopback drill. */
export async function listen(ctx: Context) {
	await using setup = new AsyncDisposableStack();
	const child = setup.use(await open(ctx));
	const warm = await child.transport.request(ctx, { type: 'plan', input: { quantity: 1 } });
	if (warm.type !== 'planned') throw new Error('The remote packing thread did not warm up.');
	const server = createServer(async (incoming, reply) => {
		if (incoming.method !== 'POST' || incoming.url !== '/') {
			reply.writeHead(404).end();
			return;
		}
		try {
			// Buffer one small drill request, then validate it with the thread's input schema.
			let body = '';
			incoming.setEncoding('utf8');
			for await (const chunk of incoming) {
				body += chunk;
				if (body.length > 256) {
					reply.writeHead(413).end();
					return;
				}
			}
			const input = await codec.read(planner.request, JSON.parse(body));
			const answer = await child.transport.request(ctx, { type: 'plan', input });
			if (answer.type !== 'planned') {
				reply.writeHead(503).end();
				return;
			}
			reply.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer.plan));
		} catch {
			reply.writeHead(500).end();
		}
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	setup.defer(async () => {
		const closed = new Promise<void>((resolve, reject) => {
			server.close((error) => error ? reject(error) : resolve());
		});
		server.closeAllConnections();
		await closed;
	});
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('Expected a packing HTTP listener.');
	const owned = setup.move();
	return { url: new URL(`http://127.0.0.1:${address.port}`), [Symbol.asyncDispose]: () => owned.disposeAsync() };
}
