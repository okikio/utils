/** Coordinator admission is separate from provider invocation and includes asynchronous preflight. @module */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { registerCases as capacityCases } from './fixtures/serve-capacity.ts';
import { registerCases as progressCases } from './fixtures/serve-progress.ts';
import { describe } from 'node:test';

describe('workflow/serve', () => {
	capacityCases();
	progressCases();
});
