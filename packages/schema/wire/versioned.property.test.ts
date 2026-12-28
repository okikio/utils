import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as fc from 'fast-check';
import * as schema from '@okikio/schema';
import * as wire from './mod.ts';
import { Job } from './fixtures/job.ts';

describe('versioned migrations', () => {
	it('keeps its parser, migration and exported schemas together after the caller edits a revision', () => {
		const first = { revision: 1, schema: wire.object({ name: schema.string() }) };
		const second = {
			revision: 2,
			schema: wire.object({ name: schema.string(), priority: schema.number() }),
			up: (previous: { name: string }) => ({ ...previous, priority: 1 }),
		};
		const entries = [first, second] as const;
		const contract = wire.versioned('task', entries);
		const before = contract.jsonSchema();
		second.up = (previous) => ({ ...previous, priority: 9 });
		Object.assign(second, { schema: wire.object({ unrelated: schema.boolean() }) });
		Object.assign(entries, { 0: second });
		expect(contract.parse({ name: 'first' })).toEqual({ name: 'first', priority: 1 });
		expect(contract.jsonSchema()).toEqual(before);
	});

	it('migrates every generated revision 1 record to a valid revision 2 record', () => {
		const revisionOne = fc.record({
			name: fc.string(),
			zone: fc.option(fc.string(), { nil: undefined }),
			extra: fc.option(fc.jsonValue(), { nil: undefined }),
		}, { requiredKeys: ['name'] });
		fc.assert(fc.property(revisionOne, (record) => {
			const job = Job.parse(record);
			expect(job.name).toBe(record.name);
			expect(job.priority).toBe(3);
			if (record.zone !== undefined) expect(job.region).toBe(record.zone);
			// The migrated record survives a write and a second read unchanged in its declared fields.
			const again = Job.parse(Job.encode(job));
			expect(again.name).toBe(job.name);
			expect(again.region).toBe(job.region);
		}));
	});
});
