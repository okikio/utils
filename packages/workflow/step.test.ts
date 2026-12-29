import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as context from '@okikio/context';
import * as workflow from './mod.ts';

it('captures input before scheduling and never calls a local read during description', async () => {
	const Job = workflow.define({ id: 'read', version: '1', input: schema.number(), result: schema.number() });
	let calls = 0;
	const Read = {
		id: 'counter',
		version: '1',
		input: schema.object({ count: schema.number() }),
		result: schema.number(),
		run(input: { count: number }) {
			calls++;
			return input.count;
		},
	};
	const input = { count: 1 };
	const request = workflow.step(Read, input);
	input.count = 2;
	const command = request[Symbol.iterator]().next().value;
	if (typeof command === 'number') throw new Error('Missing instruction');
	expect(workflow.describe(command, '0:').payload).toEqual({ id: 'counter', version: '1', input: { count: 1 } });
	expect(calls).toBe(0);
	await using owner = context.create({ id: 'counter' });
	await using ctx = await workflow.context({ definition: Job, input: 1, runId: 'run', ctx: owner });
	await using scheduler = workflow.scheduler();
	const implementation = workflow.handler(Job, function* () {
		return yield* request;
	});
	expect(await workflow.run({ ctx, implementation, scheduler })).toBe(1);
	expect(calls).toBe(1);
});
