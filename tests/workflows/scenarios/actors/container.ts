/** Run one actor worker inside its own Node container. @module */
import process from 'node:process';
import { connect, createServer } from 'node:net';
import { once } from 'node:events';
import { Transform } from 'node:stream';
import { setTimeout as pause } from 'node:timers/promises';
import postgresjs from 'postgres';
import * as actors from '@okikio/workflow/actors';
import * as postgres from '@okikio/storage/actors/postgres';
import { AlarmCounter } from './counter.ts';

const { DATABASE_URL, ACTOR_SCOPE, ACTOR_WORKER } = process.env;
if (!DATABASE_URL || !ACTOR_SCOPE || (ACTOR_WORKER !== 'initial' && ACTOR_WORKER !== 'replacement')) {
	throw new TypeError('The actor worker fixture requires a database, scope and worker role.');
}
const delay = Number(process.env.ACTOR_LINK_DELAY_MS ?? 0);
const expected = Number(process.env.ACTOR_TURNS ?? 2);
const route = new URL(DATABASE_URL);
// Delay both directions of the replacement's actual PostgreSQL connection.
// The bridge is local, so this models latency without claiming geographic placement.
const proxy = delay === 0 ? undefined : createServer((client) => {
	const server = connect(Number(route.port || 5432), route.hostname);
	const delayed = () =>
		new Transform({
			transform(chunk, _, done) {
				setTimeout(() => done(null, chunk), delay);
			},
		});
	client.on('error', () => server.destroy());
	server.on('error', () => client.destroy());
	client.on('close', () => server.destroy());
	server.on('close', () => client.destroy());
	client.pipe(delayed()).pipe(server);
	server.pipe(delayed()).pipe(client);
});
const connection = new URL(route);
if (proxy) {
	proxy.listen(0, '127.0.0.1');
	await once(proxy, 'listening');
	const address = proxy.address();
	if (!address || typeof address === 'string') throw new Error('Expected a local proxy port.');
	connection.hostname = '127.0.0.1';
	connection.port = String(address.port);
}
const database = postgresjs(connection.toString(), { connect_timeout: 5, onnotice() {} });
const store = postgres.open({ database });
const signal = AbortSignal.timeout(55_000);
try {
	if (ACTOR_WORKER === 'initial') {
		await actors.step(AlarmCounter, {
			scope: ACTOR_SCOPE,
			leaseMs: 8000,
			store: {
				...store,
				async take(selection, lease) {
					const claim = await store.take(selection, lease);
					if (claim) {
						console.log('actor head held');
						// The test kills this container while its durable lease is outstanding.
						await pause(20_000, undefined, { signal });
					}
					return claim;
				},
			},
		});
		throw new Error('The initial worker did not stop at the claim barrier.');
	}
	let committed = 0;
	while (committed < expected) {
		signal.throwIfAborted();
		const turn = await actors.step(AlarmCounter, { scope: ACTOR_SCOPE, store });
		if (turn.type === 'idle') await pause(25, undefined, { signal });
		else if (turn.type === 'committed') committed++;
		else throw new Error(`Unexpected turn outcome ${turn.type}.`);
	}
} finally {
	await database.end({ timeout: 2 });
	proxy?.close();
}
console.log('actor heads committed');
// Keep the completed container available for the test to inspect and stop.
await pause(20_000);
