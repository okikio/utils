/** One bounded reader process per activity. The supervisor never retries a launch after an uncertain outcome. @module */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as context from '@okikio/context';
import * as resource from '@okikio/capability/resource';
import * as workflow from '@okikio/workflow';
import * as activity from '@okikio/activity';
import type { Store } from '@okikio/storage/workflow/postgres';
import { Crawl, CrawlLive, Database, Local, Policy, Read } from './crawl.ts';

/**
 * Only this worker can start its own single child. The fixed reader cannot create descendants.
 * A signal asks it to stop. Only close proves the child is gone, including after cancellation.
 */
async function title(store: Store, claim: workflow.Claim, page: string, signal: AbortSignal): Promise<string> {
	signal.throwIfAborted();
	const provider = 'local-reader';
	const id = await store.allocate(claim, provider);
	const path = fileURLToPath(new URL('./reader.ts', import.meta.url));
	const child = spawn('node', [path, page, id], {
		stdio: ['ignore', 'pipe', 'inherit'],
		env: { PATH: process.env.PATH },
	});
	let output = '';
	child.stdout.setEncoding('utf8').on('data', (text: string) => {
		output += text;
	});
	const stop = () => {
		child.kill();
	};
	const closed = new Promise<number | null>((resolve, reject) => {
		child.once('error', reject);
		child.once('close', resolve);
	});
	signal.addEventListener('abort', stop, { once: true });
	try {
		if (signal.aborted) stop();
		const code = await closed;
		await store.confirmStopped({ id, provider, evidence: 'reader-closed/' + id });
		signal.throwIfAborted();
		if (code !== 0) throw new Error('The page reader stopped without a title.');
		return output.trim();
	} finally {
		signal.removeEventListener('abort', stop);
	}
}

/** Write the page and its receipt together. A new worker can return a previous receipt before opening another reader. */
function reader(namespace: string, onPage: (page: string) => void) {
	return activity.implement(Read, {
		async run(ctx) {
			const store = await ctx.get(Database);
			const claim = ctx.claim;
			if (!claim) throw new Error('This example requires a saved workflow claim.');
			const write = { key: 'save-title', input: ctx.input, result: Read.result };
			const previous = await store.getReceipt(claim, write);
			if (previous) return previous.value;
			const value = await title(store, claim, ctx.input, ctx.signal);
			const saved = await store.transaction(claim, write, async (tx, receipt) => {
				const known = await receipt.get();
				if (known !== undefined) return known;
				await tx`insert into crawl_pages(namespace,run,page,title) values (${namespace},${claim.runId},${ctx.input},${value})`;
				return await receipt.save(value);
			});
			onPage(ctx.input);
			return saved.value;
		},
	});
}

/** Register a fresh worker lifetime. Polling recovers a missed database notification. */
export async function start(store: Store, namespace: string, onPage: (page: string) => void) {
	const client = workflow.client({ store, policy: Policy });
	const ref = await client.submit(Crawl, {}, { scope: 'tutorial', key: 'site-v1' });
	console.log(JSON.stringify({ accepted: ref.id }));
	const hostId = 'reader-' + crypto.randomUUID();
	await using owner = context.create({ id: hostId });
	await using resources = resource.create(
		resource.implementations(resource.implement(Database, { create: () => store })),
		{ ctx: owner, host: {} },
	);
	await using worker = await workflow.serve({
		store,
		resources,
		engine: Local,
		policies: [Policy],
		activities: [reader(namespace, onPage)],
		workflows: [CrawlLive],
		hostId,
		compute: { id: hostId, generation: 1, parent: 'site', ancestors: [{ id: 'site', generation: 1, capacity: 1 }] },
		shutdown: new AbortController().signal,
		pollIntervalMs: 100,
		capacity: { activations: 1, activities: 1, finalizers: 1, control: 1 },
	});
	const result = await client.wait(Crawl, ref, { signal: AbortSignal.timeout(30_000) });
	await worker.drain();
	return { completed: ref.id, result };
}
