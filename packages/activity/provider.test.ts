import { registerCases as conformanceCases } from './fixtures/provider-conformance.ts';
import { describe } from 'node:test';

describe('activity/provider', () => {
	conformanceCases();
});
