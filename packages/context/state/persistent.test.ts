import { describe } from 'node:test';
import { registerCases as openingCases } from './fixtures/persistent-opening.ts';
import { registerCases as admissionCases } from './fixtures/persistent-admission.ts';
describe('stored Context state', () => {
	openingCases();
	admissionCases();
});
