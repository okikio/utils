import { registerCases as preparationCases } from './fixtures/suite-preparation.ts';
import { registerCases as lifecycleCases } from './fixtures/suite-lifecycle.ts';
import { registerCases as cancellationCases } from './fixtures/suite-cancellation.ts';
import { describe } from 'node:test';

describe('server/gateway', () => {
	preparationCases();
	lifecycleCases();
	cancellationCases();
});
