/** Keep the runnable order recovery example in the PostgreSQL integration lane. */
import process from 'node:process';
import { describe, it } from 'node:test';
import { handoff, recover } from './fixtures/packing.ts';

const url = process.env.UTILS_TEST_DATABASE_URL;
if (!url) throw new Error('Packing recovery needs an explicit disposable PostgreSQL database.');

describe('saved packing order', { timeout: 55_000 }, () => {
	it('reclaims the same packing job on a warm subprocess and thread without changing stock', async () => {
		await handoff(url, 'crash', 'compute');
	});

	it('rejects completion from a still-running worker after its registration ends', async () => {
		await handoff(url, 'stale', 'compute');
	});

	it('moves packing to a warm remote thread while the Activity worker saves the result near PostgreSQL', async () => {
		await handoff(url, 'planned', 'compute');
	});

	it('finishes after orchestrator loss and worker replacement without reserving twice', async () => {
		await recover(url, 'orchestrator');
	});

	it('moves a saved packing step across threads, a pool subprocess, and a process main thread', async () => {
		await recover(url, 'move');
	});
});
