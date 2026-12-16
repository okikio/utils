/** Let the parent kill the dispatch process after the sink commits and before outbox acknowledgement. */
import process from 'node:process';
import postgresjs from 'postgres';
import * as context from '@okikio/context';
import * as delivery from '@okikio/storage/outbox/effect';
import * as outbox from '@okikio/storage/outbox/postgres';
import { receiver } from './effects.ts';

const url = process.env.UTILS_TEST_DATABASE_URL;
const namespace = process.argv[2];
if (!url || !namespace || !process.send) throw new Error('The relay fixture requires an owned namespace and IPC.');
const send = process.send.bind(process);
const database = postgresjs(url);
try {
	await using ctx = context.create({ id: 'actor-relay-child' });
	await delivery.dispatch(ctx, outbox.open({ database, namespace }), [
		receiver(database, namespace, () =>
			new Promise<never>((_, reject) => {
				process.once('disconnect', () => reject(new Error('Fixture parent disconnected.')));
				send('accepted');
			})),
	]);
	throw new Error('The relay did not stop at the acceptance barrier.');
} finally {
	await database.end({ timeout: 1 });
}
