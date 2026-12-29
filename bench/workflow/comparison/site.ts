/** HTTP, parsing and duplicate discovery on a closed loopback site. @module */
import { createServer } from 'node:http';
import { once } from 'node:events';

/** Two different shapes of durable work. */
export type Workload = 'crawl' | 'chain';
/** The small durable answer passed back to either coordinator. */
export interface Page {
	id: number;
	links: number[];
	title: string;
}

/** Each pair of pages leads to the same next pair, plus a duplicate and a cycle. */
export async function site() {
	const server = createServer((request, response) => {
		const id = Number(request.url?.slice(1));
		const first = id === 0 ? 1 : id + 1 + id % 2;
		const links = first < 25 ? [first, first + 1, first, 0] : [0];
		response.setHeader('content-type', 'text/html');
		response.end(
			'<title>Page ' + id + '</title><p>' + 'content '.repeat(1024) + '</p>' +
				links.map((link) => '<a href="/' + link + '">next</a>').join(''),
		);
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('Missing loopback address.');
	return {
		origin: 'http://127.0.0.1:' + address.port,
		async [Symbol.asyncDispose]() {
			await server[Symbol.asyncDispose]();
		},
	};
}

/** Keep the sequential control free of HTTP work. The parser accepts only the fixture. */
export async function visit(origin: string, mode: Workload, id: number): Promise<Page> {
	calls++;
	if (mode === 'chain') return { id, title: String(id), links: [] };
	active++;
	peak = Math.max(peak, active);
	try {
		const response = await fetch(origin + '/' + id, { signal: AbortSignal.timeout(5000) });
		const html = await response.text();
		return {
			id,
			title: html.match(/<title>([^<]+)<\/title>/u)![1]!,
			links: Array.from(html.matchAll(/href="\/(\d+)"/gu), (m) => Number(m[1])),
		};
	} finally {
		active--;
	}
}

// Diagnostic counters never affect scheduling. A fresh process owns each pair of samples.
let starts = 0;
let calls = 0;
let active = 0;
let peak = 0;

/** Reset only the per-job high water mark outside the measured interval. */
export function beginSample(): void {
	peak = active;
}

/** Return how often the deterministic plan started and the external handler ran. */
export function counts() {
	return { starts, calls, peak };
}

/** Both adapters drive the same deterministic schedule. Only the engine decides how to wait. */
export function* plan(mode: Workload): Generator<number[], string[], Page[]> {
	starts++;
	const titles: string[] = [];
	if (mode === 'chain') {
		for (let id = 0; id < 32; id++) {
			const [page] = yield [id];
			titles.push(page!.title);
		}
		return titles;
	}
	const seen = new Set([0]);
	let batch = [0];
	while (batch.length) {
		const pages = yield batch;
		batch = [];
		for (const page of pages) {
			titles.push(page.title);
			for (const link of page.links) {
				if (seen.has(link)) continue;
				seen.add(link);
				batch.push(link);
			}
		}
	}
	return titles;
}
