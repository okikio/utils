import { registerCases as parsingCases } from './fixtures/suite-parsing.ts';
import { registerCases as framingCases } from './fixtures/suite-framing.ts';
import { registerCases as forwardingCases } from './fixtures/suite-forwarding.ts';
import { describe } from 'node:test';

describe('http/request', () => {
	parsingCases();
	framingCases();
	forwardingCases();
});
