/** Count potential HTML tag starts. This measures a byte scan, not HTML parsing or workflow scheduling. @module */
import { Buffer } from 'node:buffer';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { site } from './site.ts';

const binary = await readFile(new URL('../../../.tmp/live/scan.wasm', import.meta.url));
const module = new WebAssembly.Module(binary);
const { memory, scan } = new WebAssembly.Instance(module).exports as {
	memory: WebAssembly.Memory;
	scan: (n: number) => number;
};
const bytes = new Uint8Array(memory.buffer);

function simd(page: Uint8Array): number {
	bytes.set(page);
	return scan(page.length);
}

function search(page: Uint8Array): number {
	let count = 0;
	for (let i = page.indexOf(60); i !== -1; i = page.indexOf(60, i + 1)) count++;
	return count;
}

function visit(pages: Uint8Array[], rounds: number, read: (page: Uint8Array) => number) {
	let total = 0;
	for (let n = 0; n < rounds; n++) for (const page of pages) total += read(page);
	return total;
}

/** Preload the pages once. Each sample includes dispatch and joining, excluding thread startup. */
async function submit(worker: Worker, rounds: number): Promise<number> {
	const done = once(worker, 'message');
	worker.postMessage(rounds);
	return (await done)[0] as number;
}

async function profile() {
	await using server = await site();
	const pages: Uint8Array[] = [];
	for (let id = 0; id < 25; id++) {
		pages.push(new Uint8Array(await (await fetch(server.origin + '/' + id)).arrayBuffer()));
	}
	const buffers = pages.map((page) => Buffer.from(page.buffer, page.byteOffset, page.length));
	await using pool = new AsyncDisposableStack();
	const workers = [pages.slice(0, 13), pages.slice(13)].map((part) => {
		const worker = new Worker(new URL(import.meta.url), { workerData: part });
		pool.defer(async () => {
			await worker.terminate();
		});
		return worker;
	});
	await Promise.all(workers.map((worker) => once(worker, 'message')));
	for (const rounds of [1, 128]) {
		const jobs = {
			indexOf: () => visit(pages, rounds, search),
			buffer: () => visit(buffers, rounds, search),
			simd: () => visit(pages, rounds, simd),
			threads: async () => {
				const totals = await Promise.all(workers.map((worker) => submit(worker, rounds)));
				return totals[0]! + totals[1]!;
			},
		};
		for (const [name, run] of Object.entries(jobs)) {
			const times: number[] = [];
			let count = 0;
			for (let i = 0; i < 51; i++) {
				const start = performance.now();
				count = await run();
				times.push(performance.now() - start);
			}
			times.sort((a, b) => a - b);
			console.log({ name, pages: rounds * pages.length, count, medianUs: Math.round(times[25]! * 1000) });
		}
	}
}

if (isMainThread) {
	if (import.meta.main) await profile();
} else {
	const pages = workerData as Uint8Array[];
	parentPort!.on('message', (rounds: number) => parentPort!.postMessage(visit(pages, rounds, simd)));
	parentPort!.postMessage('ready');
}
