import { registerCases as headersCases } from './fixtures/suite-headers.ts';
import { registerCases as transportCases } from './fixtures/suite-transport.ts';
import { describe } from 'node:test';

describe('http/response', () => {
	headersCases();
	transportCases();
});
