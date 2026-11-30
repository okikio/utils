/** Shared test contract: a job that gained a required priority in revision 2 and renamed zone to region. @module */
import * as schema from '@okikio/schema';
import * as wire from '../mod.ts';

/** Revision 1 output. */
export interface JobOneType {
	readonly name: string;
	readonly zone?: string;
}

/** The job contract used by the tests. */
export const Job = wire.versioned(
	'job',
	[
		{ revision: 1, schema: wire.object({ name: schema.string(), zone: schema.optional(schema.string()) }) },
		{
			revision: 2,
			schema: wire.object({
				name: schema.string(),
				priority: schema.number({ integer: true, minimum: 1, maximum: 5 }),
				zone: wire.deprecated(schema.optional(schema.string()), { since: '1.1.0', use: 'region' }),
				region: schema.optional(schema.string()),
			}),
			up: (previous: JobOneType) => ({ ...previous, priority: 3 }),
		},
	] as const,
);
