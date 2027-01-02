/** Production PostgreSQL admission, activity claims and observation for each workload. @module */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as storage from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import * as schema from '@okikio/schema';
import postgres from 'postgres';
import { observe } from './driver.ts';
import { argv } from 'node:process';
import { plan, visit } from './site.ts';
import type { Page, Workload } from './site.ts';

const Local = engine.define({ id: 'compare.local' });
const ModeSchema = schema.oneOf(['chain', 'crawl']);
const Read = activity.define({
	id: 'compare.read',
	version: '1',
	input: schema.object({ mode: ModeSchema, id: schema.number() }),
	result: schema.object({ id: schema.number(), title: schema.string(), links: schema.array(schema.number()) }),
	placement: engine.require(Local),
});
const Job = workflow.define({
	id: 'compare.run',
	version: '1',
	activities: [Read],
	input: ModeSchema,
	result: schema.array(schema.string()),
});
const Policy = workflow.PolicySchema.parse({
	id: 'compare.policy',
	version: '1',
	limits: {
		inputBytes: 4096,
		resultBytes: 4096,
		historyBytes: 262144,
		pendingRoots: 4,
		reservedSuccessors: 0,
		pendingChildren: 0,
		pendingFinalizers: 0,
	},
	claims: { leaseMs: 30000, renewEveryMs: 5000, recoverEveryMs: 1000 },
	activities: [{
		definition: Read,
		maxAttempts: 1,
		deadlineMs: 20000,
		retry: 'transient',
		delay: { initialMs: 100, maximumMs: 500 },
		recovery: 'retry',
		requires: [],
	}],
	workflows: [{ definition: Job, maxInstructions: 100, requires: ['workflow.controls', 'workflow.steps'] }],
	successors: [],
	finalizers: [],
	retention: { dedupeMs: 3600000, resultsMs: 3600000, auditMs: 3600000 },
});
function read(id: number) {
	return activity.request(Read, { id, mode: 'crawl' }, { key: String(id) });
}
const Program = workflow.handler(Job, function* (ctx) {
	const work = plan(ctx.input);
	let next = work.next();
	while (!next.done) {
		let pages: Page[];
		if (ctx.input === 'chain') {
			const id = next.value[0]!;
			pages = [yield* activity.request(Read, { id, mode: 'chain' }, { key: String(id) })];
		} else {
			pages = [...yield* workflow.map(next.value, read, { key: String, concurrency: 2 })];
		}
		next = work.next(pages);
	}
	return next.value;
});

/** Reuse the same frontier, page parser and batch sizes. Saved local steps
 * share the activation and allow two reads in flight, matching the DBOS page batches. */
function localProgram(origin: string) {
	const Visit = {
		id: 'compare.visit',
		version: '1',
		input: schema.object({ mode: ModeSchema, id: schema.number() }),
		result: schema.object({ id: schema.number(), title: schema.string(), links: schema.array(schema.number()) }),
		run(input: { mode: Workload; id: number }) {
			return visit(origin, input.mode, input.id);
		},
	};
	return workflow.handler(Job, function* (ctx) {
		const work = plan(ctx.input);
		let next = work.next();
		while (!next.done) {
			let pages: Page[];
			if (ctx.input === 'chain') {
				const id = next.value[0]!;
				pages = [yield* workflow.step(Visit, { mode: 'chain', id }, { key: String(id) })];
			} else {
				pages = [
					...yield* workflow.map(next.value, (id) => workflow.step(Visit, { mode: 'crawl', id }), {
						key: String,
						concurrency: 2,
					}),
				];
			}
			next = work.next(pages);
		}
		return next.value;
	});
}

/**
 * Time local instruction calls only in the diagnostic run. A pair of pages
 * can be committing together. Start the clock on the first entry and stop
 * when the last writer returns so their shared wall time counts once.
 */
class Checkpoints {
	accepted = 0;
	activated = 0;
	loaded = 0;
	first = 0;
	last = 0;
	active = 0;
	start = 0;
	elapsed = 0;
	count = 0;

	/** Wrap this benchmark's store before starting its one worker. */
	constructor(store: storage.JobStore) {
		// Count only successful activations. Empty worker scans can overlap submission.
		const activate = store.activate;
		store.activate = async (...args) => {
			const activation = await activate.apply(store, args);
			if (activation) this.activated = performance.now();
			return activation;
		};
		const read = store.readSteps!;
		store.readSteps = async (...args) => {
			const steps = await read.apply(store, args);
			this.loaded = performance.now();
			return steps;
		};
		const write = store.instruction;
		store.instruction = async (...args) => {
			if (this.active++ === 0) this.start = performance.now();
			if (this.count++ === 0) this.first = this.start;
			try {
				return await write.apply(store, args);
			} finally {
				if (--this.active === 0) {
					this.last = performance.now();
					this.elapsed += this.last - this.start;
				}
			}
		};
	}

	/** Jobs run one after the other. Reset only after the client observes completion. */
	report(submitted: number) {
		const end = performance.now();
		const result = {
			checkpoints: this.count,
			// The worker can claim after commit before submit's reply arrives.
			// Measure both from the same start instead of subtracting them.
			submitMs: this.accepted - submitted,
			activationMs: this.activated - submitted,
			historyMs: this.loaded - this.activated,
			beforeMs: this.first - submitted,
			writingMs: this.elapsed,
			betweenMs: this.last - this.first - this.elapsed,
			afterMs: end - this.last,
		};
		this.count = 0;
		this.elapsed = 0;
		return result;
	}
}

/** Keep worker setup, migrations and pool teardown outside observation. */
export async function utils(
	url: string,
	origin: string,
	adapter: 'cold' | 'live' | 'local',
	resources: AsyncDisposableStack,
) {
	const profile = argv.includes('--statements') ? observe(url, resources) : undefined;
	const database = postgres(url, {
		max: 8,
		onnotice() {},
		debug: profile?.debug ?? false,
	});
	resources.defer(() => database.end());
	await storage.migrate({ database });
	const store = resources.use(storage.open({ database, namespace: crypto.randomUUID() }));
	let checkpoints: Checkpoints | undefined;
	if (profile && adapter === 'local') checkpoints = new Checkpoints(store);
	const client = store.jobs(Policy);
	const reader = activity.handler(Read, (ctx) => visit(origin, ctx.input.mode, ctx.input.id));
	resources.use(
		await workflow.serve({
			store,
			engine: Local,
			hostId: 'compare',
			policies: [Policy],
			workflows: [adapter === 'local' ? localProgram(origin) : Program],
			activities: [reader],
			resume: adapter === 'cold' ? 'replay' : 'auto',
			pollIntervalMs: 10,
			capacity: { activations: 1, activities: 2, finalizers: 1, control: 1 },
			shutdown: new AbortController().signal,
		}),
	);
	return async function run(mode: Workload) {
		profile?.reset();
		const submitted = profile ? performance.now() : 0;
		const ref = await client.submit(Job, mode, { scope: 'profile', key: crypto.randomUUID() });
		if (checkpoints) checkpoints.accepted = performance.now();
		const results = await client.wait(Job, ref, { signal: AbortSignal.timeout(60000), intervalMs: 10 });
		if (profile) console.error({ mode, adapter, ...profile.counts, ...checkpoints?.report(submitted) });
		return results;
	};
}
