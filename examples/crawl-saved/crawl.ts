/** Save two local pages in order. Only activities can read pages or commit their results. @module */
import * as schema from '@okikio/schema';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as resource from '@okikio/capability/resource';

/** Select workers that can read the tutorial's local pages. */
export const Local = engine.define({ id: 'crawl.local' });

/** Give the reader the database that owns the activity claim and its receipt. */
export const Database = resource.define<postgres.Store>()({
	id: 'crawl.database',
	description: 'Borrow the store that issued this activity claim.',
});

const PageSchema = schema.union([schema.literal('index'), schema.literal('details')]);
const TitleSchema = schema.string({ minLength: 1, maxLength: 128 });

/** Read one named page on a local worker and return its validated title. */
export const Read = activity.define({
	id: 'crawl.read',
	version: '1',
	input: PageSchema,
	result: TitleSchema,
	placement: engine.require(Local),
	resources: [Database],
});

/** Save the two titles together after both page reads complete. */
export const Crawl = workflow.define({
	id: 'crawl.saved',
	version: '1',
	input: schema.object({}),
	result: schema.object({ index: TitleSchema, details: TitleSchema }),
	activities: [Read],
});

/** On recovery the interpreter returns saved titles for steps it has already recorded. */
export const CrawlLive = workflow.implement(Crawl, function* () {
	const index = yield* activity.request(Read, 'index', { key: 'index' });
	const details = yield* activity.request(Read, 'details', { key: 'details' });
	return { index, details };
});

/** Limit the tutorial to one small site and three attempts per page. All lease and retry times are milliseconds. */
export const Policy = workflow.PolicySchema.parse({
	id: 'crawl.policy',
	version: '1',
	limits: {
		inputBytes: 4096,
		resultBytes: 4096,
		historyBytes: 32768,
		pendingRoots: 4,
		reservedSuccessors: 0,
		pendingChildren: 0,
		pendingFinalizers: 0,
	},
	claims: { leaseMs: 5000, renewEveryMs: 500, recoverEveryMs: 100 },
	activities: [{
		definition: Read,
		maxAttempts: 3,
		deadlineMs: 20_000,
		retry: 'transient',
		delay: { initialMs: 100, maximumMs: 500 },
		recovery: 'retry',
		requires: ['postgres.transactions', 'postgres.receipts'],
	}],
	workflows: [{ definition: Crawl, maxInstructions: 4, requires: [] }],
	successors: [],
	finalizers: [],
	retention: { dedupeMs: 3_600_000, resultsMs: 3_600_000, auditMs: 3_600_000 },
});
