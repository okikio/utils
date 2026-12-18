/** Operator controls, shared-schema maintenance, and bounded retention against real PostgreSQL. */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { describe } from 'node:test';
import { lifecycle } from './operations-fixture.ts';
import { registerCases as migrationsCases } from './operations-migrations.ts';
import { registerCases as subscriptionsCases } from './operations-subscriptions.ts';
import { registerCases as retentionCases } from './operations-retention.ts';
describe('durable operations and maintenance', { concurrency: false }, () => {
	lifecycle();
	migrationsCases();
	subscriptionsCases();
	retentionCases();
});
