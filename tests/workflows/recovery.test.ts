/**
 * Real PostgreSQL and fresh execution processes. The default lane owns a pinned container;
 * UTILS_WORKFLOW_TEST_DATABASE_URL explicitly borrows a disposable database for process-crash test.
 * @module
 */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { describe } from 'node:test';
import { lifecycle } from './recovery-fixture.ts';
import { registerCases as transactionsCases } from './recovery-transactions.ts';
import { registerCases as receiptsCases } from './recovery-receipts.ts';
import { registerCases as workersCases } from './recovery-workers.ts';
import { registerCases as readinessCases } from './recovery-readiness.ts';
describe('PostgreSQL process-crash recovery', { timeout: 240_000, concurrency: false }, () => {
	lifecycle();
	transactionsCases();
	receiptsCases();
	workersCases();
	readinessCases();
});
