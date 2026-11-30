import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import fc from 'fast-check';
import { Job } from './fixtures/job.ts';

describe('versioned migrations', () => {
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
