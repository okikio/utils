/** Discover links in bounded rounds. Only activities can read pages or commit their results. @module */
import type { pages } from './pages.ts';
import * as schema from '@okikio/schema';
import type * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as resource from '@okikio/capability/resource';

/** Select workers that can read the tutorial's local pages. */
export const Local = engine.define({ id: 'crawl.local' });

/** Supply the worker's page destination without capturing a connection in the handler. */
export const Destination = resource.define<{
	store: postgres.Store;
	table: Awaited<ReturnType<typeof pages>>;
	onPage: (page: string) => void;
}>({
	id: 'crawl.destination',
	description: 'Save a page with its receipt, then report the commit.',
});

const PageSchema = schema.union([schema.literal('index'), schema.literal('details'), schema.literal('guide')]);
type Page = schema.Output<typeof PageSchema>;

/** Save the links with the title so a replacement can rebuild the next round. */
export const CaptureSchema = schema.object({
	title: schema.string({ minLength: 1, maxLength: 128 }),
	links: schema.array(PageSchema, { maxLength: 8 }),
});

/** Read one of three bundled documents on a local worker. */
export const Read = activity.define({
	id: 'crawl.read',
	version: '2',
	input: PageSchema,
	result: CaptureSchema,
	placement: engine.require(Local),
	resources: [Destination],
});

/** Report first discovery order. Titles stay in the application table. */
export const Crawl = workflow.define({
	id: 'crawl.saved',
	version: '2',
	input: schema.object({}),
	result: schema.object({ visited: schema.array(PageSchema, { maxLength: 3 }) }),
	activities: [Read],
});

/** Describe the work without opening a file during replay. */
function read(page: Page) {
	return activity.request(Read, page, { key: page });
}

/** Recorded results arrive in input order even if readers finish in a different order. */
export const CrawlLive = workflow.handler(Crawl, function* () {
	const seen = new Set<Page>(['index']);
	let batch: Page[] = ['index'];
	while (batch.length > 0) {
		const results = yield* workflow.map(batch, read, { key: String, concurrency: 2 });
		batch = [];
		for (const result of results) {
			for (const link of result.links) {
				if (seen.has(link)) continue;
				seen.add(link);
				batch.push(link);
			}
		}
	}
	return { visited: [...seen] };
});

/** Limit the tutorial to one small site and three attempts per page. All lease and retry times are milliseconds. */
export const Policy = workflow.PolicySchema.parse({
	id: 'crawl.policy',
	version: '2',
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
	workflows: [{ definition: Crawl, maxInstructions: 6, requires: ['workflow.controls'] }],
	successors: [],
	finalizers: [],
	retention: { dedupeMs: 3_600_000, resultsMs: 3_600_000, auditMs: 3_600_000 },
});
