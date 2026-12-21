/** Submit or observe one durable order from any host that can reach the saved-work database. */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import process from 'node:process';
import postgresjs from 'postgres';
import * as storage from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { Packing, Policy } from './order.ts';

const url = process.env.UTILS_TEST_DATABASE_URL;
const namespace = process.env.PACKING_NAMESPACE;
if (!url || !namespace) throw new Error('Set a disposable database URL and a PACKING_NAMESPACE.');
const command = process.argv[2];
if (command !== 'submit' && command !== 'wait') throw new Error('Choose submit or wait.');

const database = postgresjs(url, { max: 2, onnotice() {} });
try {
	await using store = storage.open({ database, namespace, notifications: false });
	const client = workflow.client({ store, policy: Policy });
	const ref = await client.submit(Packing, { id: 'order-712', quantity: 3 }, { scope: namespace, key: 'order-712' });
	const result = command === 'wait' ? await client.wait(Packing, ref, { signal: AbortSignal.timeout(30_000) }) : null;
	console.log(JSON.stringify({ id: ref.id, result }));
} finally {
	await database.end({ timeout: 2 });
}
