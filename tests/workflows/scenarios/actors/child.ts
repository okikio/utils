/** Pause at a persisted crash boundary and let the parent kill the actual worker. @module */
import process from 'node:process';
import postgresjs from 'postgres';
import * as actors from '@okikio/workflow/actors';
import * as postgres from '@okikio/storage/actors/postgres';
import { AlarmCounter, Counter } from './counter.ts';

const [, , scope, boundary, kind, revision] = process.argv;
const url = process.env.UTILS_ACTOR_TEST_DATABASE_URL;
if (!scope || !url || (boundary !== 'claimed' && boundary !== 'committed') || !process.send) {
	throw new Error('The actor recovery fixture needs an owned database, scope, and IPC boundary.');
}

const database = postgresjs(url);
const backing = postgres.open({
	database,
	...(revision === undefined ? {} : { route: { scope, revision: Number(revision) } }),
});
const send = process.send.bind(process);

/** Keep IPC open until the scenario kills this process. No timer decides the crash point. */
function held(at: string): Promise<never> {
	return new Promise((_, reject) => {
		process.once('disconnect', () => reject(new Error('The fixture parent disconnected.')));
		send(at);
	});
}

try {
	await actors.step(kind === AlarmCounter.kind ? AlarmCounter : Counter, {
		scope,
		store: {
			...backing,
			async take(selection, milliseconds) {
				const claim = await backing.take(selection, milliseconds);
				if (claim && boundary === 'claimed') await held('claimed');
				return claim;
			},
			async finish(claim, value) {
				const committed = await backing.finish(claim, value);
				if (committed && boundary === 'committed') await held('committed');
				return committed;
			},
		},
	});
	throw new Error('The child did not reach the requested crash boundary.');
} finally {
	await database.end({ timeout: 1 });
}
