/** Count driver work in a separate Node diagnostic run. @module */
import { channel } from 'node:diagnostics_channel';
import { Socket } from 'node:net';

/**
 * Watch only client sockets to the test database port. Keep Postgres.js in
 * charge of opening and configuring them. Changing its socket factory would
 * also change its read path and make this a different workload.
 */
export function observe(url: string, resources: AsyncDisposableStack) {
	const port = Number(new URL(url).port || 5432);
	const counts = { statements: 0, parameters: 0, writes: 0, bytes: 0 };
	const clients = channel('net.client.socket');

	function connected(this: Socket) {
		if (this.remotePort !== port) return;
		// The comparison owns this connection until pool shutdown. Intercept
		// this instance only. Forward every overload and the backpressure flag.
		this.write = new Proxy(this.write, {
			apply(write, socket: Socket, args) {
				const before = socket.bytesWritten;
				const accepted = Reflect.apply(write, socket, args);
				counts.writes++;
				counts.bytes += socket.bytesWritten - before;
				return accepted;
			},
		});
	}

	function watch(message: unknown) {
		if (!message || typeof message !== 'object' || !('socket' in message)) return;
		if (message.socket instanceof Socket) message.socket.once('connect', connected);
	}
	clients.subscribe(watch);
	resources.defer(() => clients.unsubscribe(watch));

	return {
		counts,
		debug(_connection: number, _text: string, values: readonly unknown[]) {
			counts.statements++;
			counts.parameters += values.length;
		},
		reset() {
			counts.statements = 0;
			counts.parameters = 0;
			counts.writes = 0;
			counts.bytes = 0;
		},
	};
}
