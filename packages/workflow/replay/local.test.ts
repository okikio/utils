/** A failed local read cannot strand a sibling write or admit more work. @module */
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import { step } from '../step.ts';
import { ExecutionError } from '../execution.ts';
import { localValues } from './local.ts';

const Read = {
	id: 'read',
	version: '1',
	input: schema.string(),
	result: schema.string(),
	run(key: string) {
		return key;
	},
};
const items = ['first', 'second', 'third'].map((key) => ({ key, operation: step(Read, key) }));
it('joins in-flight lanes and gives uncertain commits priority over a sibling fault', async () => {
	const pending = Promise.withResolvers<void>();
	const started: string[] = [];
	const running = localValues(items, '0:', 2, false, async (_operation, _path, key) => {
		started.push(key);
		if (key === 'first') throw new Error('read failed');
		await pending.promise;
		throw new ExecutionError('step_commit_unknown');
	});
	pending.resolve();
	await expect(running).rejects.toMatchObject({ code: 'step_commit_unknown' });
	expect(started).toEqual(['first', 'second']);
});

it('stops taking new items after a failure even when a sibling succeeds', async () => {
	const started: string[] = [];
	await expect(localValues(items, '0:', 2, false, async (_operation, _path, key) => {
		started.push(key);
		if (key === 'first') throw new Error('read failed');
		await Promise.resolve();
		return { done: true, value: key };
	})).rejects.toThrow('read failed');
	expect(started).toEqual(['first', 'second']);
});
