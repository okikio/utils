/** One bounded reader process per activity. The supervisor never retries a launch after an uncertain outcome. @module */
import { env } from 'node:process';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as schema from '@okikio/schema';
import * as sql from '@okikio/sql/postgres';
import { executor } from '@okikio/sql/postgres/postgresjs';
import type { pages } from './pages.ts';
import * as resource from '@okikio/capability/resource';
import * as workflow from '@okikio/workflow';
import * as activity from '@okikio/activity';
import type { JobStore, Store } from '@okikio/storage/workflow/postgres';
import { CaptureSchema, Crawl, CrawlLive, Destination, Local, Policy, Read } from './crawl.ts';

/**
 * Each attempt starts at most one child. The fixed reader cannot create descendants.
 * A signal asks it to stop. Only close proves the child is gone, including after cancellation.
 */
async function capture(
	store: Store,
	claim: workflow.Claim,
	page: string,
	signal: AbortSignal,
): Promise<schema.Output<typeof CaptureSchema>> {
	signal.throwIfAborted();
	const provider = 'local-reader';
	const id = await store.allocate(claim, provider);
	const path = fileURLToPath(new URL('./reader.ts', import.meta.url));
	const child = spawn('node', [path, page, id], {
		stdio: ['ignore', 'pipe', 'inherit'],
		env: { PATH: env.PATH },
	});
	let output = '';
	child.stdout.setEncoding('utf8').on('data', (text: string) => {
		output += text;
	});
	const stop = () => {
		child.kill();
	};
	let failure: Error | undefined;
	const closed = new Promise<number | null>((resolve) => {
		child.once('error', (error) => {
			failure = error;
		});
		child.once('close', resolve);
	});
	signal.addEventListener('abort', stop, { once: true });
	try {
		if (signal.aborted) stop();
		const code = await closed;
		await store.confirmStopped({ id, provider, evidence: 'reader-closed/' + id });
		signal.throwIfAborted();
		if (failure) throw failure;
		if (code !== 0) throw new Error('The page reader stopped without a title.');
		return await schema.parse(CaptureSchema, JSON.parse(output));
	} finally {
		signal.removeEventListener('abort', stop);
	}
}

/** Write the page and its receipt together. A new worker can return a previous receipt before opening another reader. */
const ReadLive = activity.handler(Read, async (ctx) => {
	const { store, table, onPage } = await ctx.get(Destination);
	const claim = ctx.claim;
	if (!claim) throw new Error('This example requires a saved workflow claim.');
	const write = { key: 'save-page', input: ctx.input, result: Read.result };
	const previous = await store.getReceipt(claim, write);
	if (previous) return previous.value;
	const value = await capture(store, claim, ctx.input, ctx.signal);
	const saved = await store.transaction(claim, write, async (transaction, receipt) => {
		const known = await receipt.get();
		if (known !== undefined) return known;
		await sql.execute(
			executor(transaction),
			sql.insert(table, { namespace: store.namespace, run: claim.runId, page: ctx.input, title: value.title }),
		);
		return await receipt.save(value);
	});
	onPage(ctx.input);
	return saved.value;
});

/** Register a fresh worker lifetime. Polling recovers a missed database notification. */
export async function start(store: JobStore, table: Awaited<ReturnType<typeof pages>>, onPage: (page: string) => void) {
	const client = store.jobs(Policy);
	const ref = await client.submit(Crawl, {}, { scope: 'tutorial', key: 'site-v2' });
	console.log(JSON.stringify({ accepted: ref.id }));
	const hostId = 'reader-' + crypto.randomUUID();
	await using resources = await resource.open(resource.borrow(Destination, { store, table, onPage }));
	await using worker = await workflow.serve({
		store,
		resources: resources.collection,
		engine: Local,
		policies: [Policy],
		activities: [ReadLive],
		workflows: [CrawlLive],
		hostId,
		compute: { id: hostId, generation: 1, parent: 'site', ancestors: [{ id: 'site', generation: 1, capacity: 2 }] },
		shutdown: new AbortController().signal,
		// Keep the current round on a healthy worker. The crash test forces a cold replay.
		liveRuns: 1,
		pollIntervalMs: 100,
		capacity: { activations: 1, activities: 2, finalizers: 1, control: 1 },
	});
	const result = await client.wait(Crawl, ref, { signal: AbortSignal.timeout(30_000) });
	await worker.drain();
	return { completed: ref.id, result };
}
