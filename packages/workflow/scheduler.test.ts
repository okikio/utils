import { describe } from 'node:test';
import { registerCases as capacityCases } from './fixtures/scheduler-capacity.ts';
import { registerCases as placementCases } from './fixtures/scheduler-placement.ts';
describe('workflow Scheduler activity ownership', () => {
	capacityCases();
	placementCases();
});
