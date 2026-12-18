/** The same consumer program runs in a service and in a replaceable background process. */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { describe } from 'node:test';
import { lifecycle } from './execution-fixture.ts';
import { registerCases as cancellationCases } from './execution-cancellation.ts';
import { registerCases as pollingCases } from './execution-polling.ts';
describe('consistent execution and saved wake-ups', () => {
	lifecycle();
	cancellationCases();
	pollingCases();
});
