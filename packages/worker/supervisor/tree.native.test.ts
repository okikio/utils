import { it } from 'node:test';
import nodeProcess from 'node:process';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as node from '@okikio/runtime/node/process';
import * as deno from '@okikio/runtime/deno/process';
import * as process from '@okikio/worker/process';
import * as local from '@okikio/worker/local';
import * as tree from '@okikio/worker/supervisor/tree';
import * as threads from '@okikio/worker/thread';
import * as nodeThread from '@okikio/runtime/node/worker';
import * as schema from '@okikio/schema';

it('restarts a native process and its dependent local worker together', { timeout: 15_000 }, async () => {
	await using ctx = context.create({ id: 'native-tree' });
	const isDeno = 'Deno' in globalThis;
	const adapter = isDeno ? deno.create() : node.create();
	const started: string[] = [];
	let attempts = 0;
	let input: WritableStream<Uint8Array> | undefined;
	await using branch = tree.create(ctx, [
		{
			id: 'source',
			async start() {
				const first = attempts++ === 0;
				const child = await process.start(ctx, adapter, {
					command: nodeProcess.execPath,
					clearEnv: true,
					stdin: first ? 'piped' : 'null',
					arguments: [
						isDeno ? 'eval' : '-e',
						first
							? 'import process from "node:process"; process.stdin.once("data", () => process.exit(23));'
							: 'setInterval(() => {}, 1000);',
					],
				});
				if (first) input = child.stdin;
				started.push('source');
				return {
					closed: child.wait().then((reason) => ({ status: 'stopped' as const, reason })),
					async stop(reason?: unknown) {
						await using owned = child;
						await owned.stop(reason);
					},
				};
			},
		},
		{
			id: 'consumer',
			start() {
				started.push('consumer');
				return local.start(ctx, (_request, value: number) => value);
			},
		},
	], { strategy: 'rest_for_one' });
	const replaced = Promise.withResolvers<void>();
	using _observed = branch.events.subscribe((phase) => {
		if (phase === 'ready' && attempts === 2) replaced.resolve();
	});
	await branch.ready;
	if (!input) throw new Error('Expected the native child to accept the exit barrier.');
	const writer = input.getWriter();
	try {
		await writer.write(Uint8Array.of(1));
	} finally {
		writer.releaseLock();
	}
	await replaced.promise;
	expect(started).toEqual(['source', 'consumer', 'source', 'consumer']);
	await branch.stop('done');
	expect(await branch.closed).toEqual({ status: 'stopped', reason: 'done' });
});

it('joins a real thread and opens a new thread for the next request', { timeout: 15_000 }, async () => {
	await using ctx = context.create({ id: 'thread-tree' });
	const protocol = threads.protocol({ request: schema.number(), response: schema.number() });
	const module = new URL('./fixtures/thread.ts', import.meta.url);
	const open = 'Deno' in globalThis || 'Bun' in globalThis ? threads.open : nodeThread.open;
	let worker!: threads.WorkerHandle<number, number>;
	await using branch = tree.create(ctx, [{
		id: 'thread',
		start() {
			worker = open(ctx, { module, protocol });
			return worker;
		},
	}]);
	await branch.ready;
	const previous = worker;
	expect(await previous.request(ctx, 2)).toBe(4);
	const recovered = Promise.withResolvers<void>();
	using _observed = branch.events.subscribe((phase) => {
		if (phase === 'ready') recovered.resolve();
	});
	await previous.stop('replace fixture thread');
	await recovered.promise;
	expect(worker).not.toBe(previous);
	expect(await worker.request(ctx, 3)).toBe(6);
});
