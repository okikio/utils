/** Add a controlled delay to a disposable database route and drop traffic without closing the connection. */
import { createConnection, createServer } from 'node:net';
import type { Socket } from 'node:net';
import { Transform } from 'node:stream';

export async function route(destination: URL, delayMs: number) {
	const sockets = new Set<Socket>();
	let mode: 'open' | 'silent' | 'closed' = 'open';
	const server = createServer((client) => {
		if (mode === 'closed') {
			client.destroy();
			return;
		}
		const upstream = createConnection({ host: destination.hostname, port: Number(destination.port) });
		for (const socket of [client, upstream]) {
			sockets.add(socket);
			socket.on('error', () => socket.destroy());
			socket.on('close', () => {
				sockets.delete(socket);
				client.destroy();
				upstream.destroy();
			});
		}
		function link() {
			return new Transform({
				transform(bytes, _encoding, done) {
					// Recheck at delivery so a packet waiting in the delay cannot escape after a partition.
					const deliver = () => done(null, mode === 'open' ? bytes : undefined);
					if (delayMs === 0) deliver();
					else setTimeout(deliver, delayMs);
				},
			});
		}
		client.pipe(link()).pipe(upstream);
		upstream.pipe(link()).pipe(client);
	});
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', resolve);
	});
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('Expected a TCP listener.');
	const url = new URL(destination);
	url.hostname = '127.0.0.1';
	url.port = String(address.port);
	return {
		url: url.href,
		/** Keep both sockets open to represent a route that silently loses packets in both directions. */
		partition() {
			mode = 'silent';
		},
		/** Retire this route and reject both old connections and new attempts. */
		retire() {
			mode = 'closed';
			for (const socket of sockets) socket.destroy();
		},
		async [Symbol.asyncDispose]() {
			for (const socket of sockets) socket.destroy();
			await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
		},
	};
}
