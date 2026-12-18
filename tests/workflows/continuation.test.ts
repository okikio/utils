/** Real PostgreSQL and fresh-process evidence for the supported root-chain continuation contract. @module */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { describe } from 'node:test';
import { lifecycle } from './continuation-fixture.ts';
import { registerCases as rolloverCases } from './continuation-rollover.ts';
import { registerCases as reservationsCases } from './continuation-reservations.ts';
describe('bounded durable root continuation', () => {
	lifecycle();
	rolloverCases();
	reservationsCases();
});
