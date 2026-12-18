import { registerCases as requestsCases } from './fixtures/suite-requests.ts';
import { registerCases as cancellationCases } from './fixtures/suite-cancellation.ts';
import { describe } from 'node:test';

describe('worker/process/channel', () => {
	requestsCases();
	cancellationCases();
});
