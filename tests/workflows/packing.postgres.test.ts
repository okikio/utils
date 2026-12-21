/** Keep the runnable order recovery example in the PostgreSQL integration lane. */
import process from 'node:process';
import { describe, it } from 'node:test';
import { recover } from './fixtures/packing.ts';

const url = process.env.UTILS_TEST_DATABASE_URL;
if (!url) throw new Error('Packing recovery needs an explicit disposable PostgreSQL database.');

describe('saved packing order', { timeout: 55_000 }, () => {
	it('finishes after orchestrator loss and worker replacement without reserving twice', async () => {
		await recover(url, 'orchestrator');
	});

	it('moves a saved packing step across threads, a pool subprocess, and a process main thread', async () => {
		await recover(url, 'move');
	});
});
