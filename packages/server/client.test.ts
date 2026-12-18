import { describe } from 'node:test';
import { registerCases as envelopesCases } from './fixtures/client-envelopes.ts';
import { registerCases as ownershipCases } from './fixtures/client-ownership.ts';
describe('declaration-bound client', () => {
	envelopesCases();
	ownershipCases();
});
