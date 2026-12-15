/** Fingerprint declared benchmark source and consumer inputs before and after recording reports. @module */
import { createHash } from 'node:crypto';
import { globSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** These required files define dependency resolution, the toolchain and the benchmark entrypoints. */
const Configuration = [
	'deno.jsonc',
	'deno.lock',
	'package.json',
	'pnpm-lock.yaml',
	'pnpm-workspace.yaml',
	'mise.toml',
	'.mise/tasks/bench/run.sh',
	'.mise/tasks/prepare/challengers.sh',
	'mise.lock',
];

/** Native globs admit new private execution owners and fixture files without an editable file inventory. */
const Source = [
	'{packages,bench,tools,tests}/**/*.{ts,mjs,json,jsonc,csv,html,xml,txt}',
	'.mise/tasks/bench/**/*',
];

/** Installed dependencies and generated reports are represented by their source and lockfiles instead. */
const Generated = new Set(['node_modules', 'dist', '.artifacts', '.tmp']);

/**
 * Hash admitted source bytes with stable repository-relative keys. Discovered symbolic links and test files are
 * excluded. Explicit consumer indexes and archives retain their supplied path identities.
 *
 * @param directory Repository root whose source is being measured.
 * @param consumer Optional installed-consumer directory with its existing archive and import-selection indexes.
 * @returns Sorted SHA-256 identities for comparison before and after measurement. This is not a timing-result cache.
 */
export async function inputs(directory: URL, consumer?: string): Promise<Record<string, string>> {
	const root = fileURLToPath(directory);
	const paths = new Set(Configuration);
	for (
		const entry of globSync(Source, {
			cwd: directory,
			withFileTypes: true,
			exclude: (entry) => entry.isSymbolicLink() || Generated.has(entry.name) || entry.name.endsWith('.test.ts'),
		})
	) {
		if (entry.isFile()) paths.add(relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'));
	}
	if (consumer !== undefined) {
		const index = resolve(consumer, 'archives.json');
		paths.add(index);
		paths.add(resolve(consumer, 'paths.json'));
		const archives = JSON.parse(await readFile(index, 'utf8')) as string[];
		for (const path of archives) paths.add(path);
	}
	const entries: [string, string][] = [];
	for (const path of [...paths].sort()) {
		const bytes = await readFile(isAbsolute(path) ? path : resolve(root, path));
		entries.push([path, createHash('sha256').update(bytes).digest('hex')]);
	}
	return Object.fromEntries(entries);
}
