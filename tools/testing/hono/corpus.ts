/**
 * The pinned Hono corpus on disk: the upstream pin, deterministic file listing, byte hashes, JSON output and capture
 * from a checkout.
 *
 * @module
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scope } from './scope.ts';
import type { SourceType } from './types.ts';

/** This pin owns every provenance URL and prevents accidental version refreshes. */
export const Upstream = Object.freeze({
	repository: 'https://github.com/honojs/hono',
	commit: '06880c4a2b04de9dd74217f26dd831209b9c01f1',
	version: '4.13.5',
});
/** Repository root resolved from this module so invocation directory does not matter. */
export const Root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
/** Directory containing the preserved Hono sources and their manifest. */
export const Corpus = join(Root, 'tests/fixtures/hono/upstream');

/** Sorting paths makes capture and checks independent of directory enumeration order. */
export async function files(directory: string): Promise<readonly string[]> {
	const result: string[] = [];
	for (const entry of await readdir(directory, { withFileTypes: true })) {
		if (entry.name === '.git' || entry.name === 'node_modules') continue;
		const path = join(directory, entry.name);
		if (entry.isDirectory()) result.push(...await files(path));
		else if (entry.isFile()) result.push(path);
	}
	return result.sort();
}

/** Hash original bytes, not normalized or formatted source. */
export function hash(bytes: Uint8Array): string {
	return createHash('sha256').update(bytes).digest('hex');
}

/** Store plain JSON deterministically, with no wall-clock timestamps. */
export async function json(path: string, value: unknown): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, `${JSON.stringify(value, null, '\t')}\n`);
}

/** Capture complete test sources, including TSX, while keeping automatic discovery inactive. */
export async function capture(checkout: string): Promise<void> {
	const pkg = JSON.parse(await readFile(join(checkout, 'package.json'), 'utf8')) as { version?: string };
	if (pkg.version !== Upstream.version) throw new Error(`Expected Hono ${Upstream.version}, received ${pkg.version}.`);
	const selected = (await files(checkout)).filter((path) => /\.test\.(ts|tsx|json)$/.test(path));
	const entries: SourceType[] = [];
	for (const file of selected) {
		const path = relative(checkout, file).replaceAll('\\', '/');
		const preserved = `source/${path.replace(/\.(ts|tsx|json)$/, '.txt')}`;
		const bytes = await readFile(file);
		await mkdir(dirname(join(Corpus, preserved)), { recursive: true });
		await writeFile(join(Corpus, preserved), bytes);
		entries.push({ path, preserved, bytes: bytes.length, sha256: hash(bytes), scope: scope(path) });
	}
	const license = await readFile(join(checkout, 'LICENSE'));
	await mkdir(Corpus, { recursive: true });
	await writeFile(join(Corpus, 'LICENSE'), license);
	await json(join(Corpus, 'manifest.json'), {
		schemaVersion: 1,
		upstream: Upstream,
		provenance:
			'Pinned checkout supplied for this review. Content hashes identify retained bytes; they do not assert Git checkout execution.',
		license: { path: 'LICENSE', sha256: hash(license) },
		sources: entries,
	});
}
