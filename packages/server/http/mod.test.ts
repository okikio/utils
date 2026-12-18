import { describe } from 'node:test';
import { registerCases as routingCases } from './fixtures/suite-routing.ts';
import { registerCases as corsCases } from './fixtures/suite-cors.ts';
describe('framework-neutral HTTP host', () => {
	routingCases();
	corsCases();
});
