/** Add delay or packet loss to a disposable TCP route. Count query cycles only on PostgreSQL routes. */
import { createConnection, createServer } from 'node:net';
import type { Socket } from 'node:net';
import { Transform } from 'node:stream';
import { queryCycles } from './rounds.ts';

/**
 * Open a local address that forwards to `destination`, so that a test can slow down or cut the connection.
 *
 * @param destination The real server. For PostgreSQL, the route also counts the queries that got an answer.
 * @param delayMs How long each packet waits, in both directions.
 */
export async function route(destination: URL, delayMs: number) {
	const postgres = destination.protocol === 'postgres:' || destination.protocol === 'postgresql:';
	const sockets = new Set<Socket>();
	let cycles = 0;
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
		const count = postgres ? queryCycles(() => cycles++) : undefined;
		function link(observe?: (bytes: Buffer) => void) {
			return new Transform({
				transform(bytes, _encoding, done) {
					// Recheck at delivery so a packet waiting in the delay cannot escape after a partition.
					const deliver = () => {
						if (mode !== 'open') return done();
						try {
							observe?.(bytes);
							done(null, bytes);
						} catch (error) {
							done(error instanceof Error ? error : new Error(String(error)));
						}
					};
					if (delayMs === 0) deliver();
					else setTimeout(deliver, delayMs);
				},
			});
		}
		const requests = link();
		const replies = link(count);
		for (const stream of [requests, replies]) {
			stream.on('error', () => {
				client.destroy();
				upstream.destroy();
			});
		}
		client.pipe(requests).pipe(upstream);
		upstream.pipe(replies).pipe(client);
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
	if (postgres) url.searchParams.set('sslmode', 'disable');
	return {
		url: url.href,
		queryCycles: () => cycles,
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
