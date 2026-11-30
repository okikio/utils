import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as schema from '@okikio/schema';
import * as wire from './mod.ts';
import { Job } from './fixtures/job.ts';
import revisionOne from './fixtures/revisions/job/1.json' with { type: 'json' };
import revisionTwo from './fixtures/revisions/job/2.json' with { type: 'json' };

/** Stored examples of each published revision. These files are never edited; a new revision adds a file. */
const fixtures: Readonly<Record<number, readonly Record<string, unknown>[]>> = { 1: revisionOne, 2: revisionTwo };

describe('@okikio/schema/wire', () => {
	it('keeps unknown fields that a strict object rejects', () => {
		const Reading = wire.object({ value: schema.number() });
		expect(Reading.parse({ value: 1, unit: 'byte' })).toMatchObject({ value: 1, unit: 'byte' });
		expect(() => schema.object({ value: schema.number() }).parse({ value: 1, unit: 'byte' })).toThrow();
	});

	it('reads every stored revision with the latest reader', async () => {
		for (const record of [...fixtures[1]!, ...fixtures[2]!]) {
			const job = Job.parse(record);
			expect(job.name).toBe(record.name);
			expect(job.priority).toBeGreaterThanOrEqual(1);
		}
	});

	it('migrates revision 1 and copies a deprecated field to its replacement', () => {
		const job = Job.parse({ name: 'thumbnail', zone: 'eu' });
		expect(job.priority).toBe(3);
		expect(job.region).toBe('eu');
		expect(Job.parse({ revision: 2, name: 'x', priority: 1, zone: 'eu', region: 'us' }).region).toBe('us');
	});

	it('reads a newer revision tolerantly, or rejects it when asked', () => {
		const newer = { revision: 3, name: 'resize', priority: 2, deadline: '2026-01-01T00:00:00Z' };
		expect(Job.parse(newer)).toMatchObject({ name: 'resize', priority: 2, deadline: '2026-01-01T00:00:00Z' });
		const Strict = wire.versioned('strict', [{ revision: 1, schema: wire.object({ a: schema.string() }) }], {
			forward: 'reject',
		});
		expect(() => Strict.parse({ revision: 2, a: 'x' })).toThrow(wire.RevisionError);
		expect(() => Job.parse({ revision: 0, name: 'x' })).toThrow(wire.RevisionError);
	});

	it('writes only declared, current fields with the latest revision', () => {
		const encoded = Job.encode(Job.parse({ name: 'thumbnail', zone: 'eu', owner: 'team-a' }));
		expect(encoded).toMatchObject({ revision: 2, name: 'thumbnail', priority: 3, region: 'eu' });
		expect(Object.hasOwn(encoded as object, 'zone')).toBe(false);
		expect(Object.hasOwn(encoded as object, 'owner')).toBe(false);
	});

	it('keeps writing a deprecated field when write is true', () => {
		const Renamed = wire.versioned('renamed', [{
			revision: 1,
			schema: wire.object({
				old: wire.deprecated(schema.optional(schema.string()), { since: '1', use: 'next', write: true }),
				next: schema.optional(schema.string()),
			}),
		}]);
		expect(Renamed.encode(Renamed.parse({ old: 'v' }))).toMatchObject({ old: 'v', next: 'v', revision: 1 });
	});

	it('projects each revision to JSON Schema and marks deprecated fields', () => {
		const [one, two] = Job.jsonSchema();
		expect(one!.revision).toBe(1);
		expect((two!.schema.properties as Record<string, Record<string, unknown>>).zone!.deprecated).toBe(true);
		expect(two!.schema.additionalProperties).toBe(true);
	});

	it('rejects revisions that skip a number or lack an up step', () => {
		const one = { revision: 1, schema: wire.object({}) };
		expect(() => wire.versioned('gap', [one, { revision: 3, schema: wire.object({}), up: (v: object) => v }]))
			.toThrow(TypeError);
		expect(() => wire.versioned('no-up', [one, { revision: 2, schema: wire.object({}) }])).toThrow(TypeError);
	});
});
