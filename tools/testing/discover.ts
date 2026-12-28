/** Discover tests once; classify only capabilities that need a specific host or external resource. @module */
import { glob, lstat } from 'node:fs/promises';
import { join, sep } from 'node:path';

import { classify, Ignored, isTestPath, type Runtime, type TestFile, TestPattern } from './family.ts';

export { classify } from './family.ts';
export type { Family, Runtime, TestFile } from './family.ts';

/** Native globs traverse only selected source directories; this module classifies the discovered tests. */
export async function discover(root: string, filters: readonly string[] = []): Promise<readonly TestFile[]> {
	const selected = filters.map(testPath);
	const all = selected.length === 0 || selected.includes('.');
	const directories = all ? ['packages', 'tests', 'tools', 'bench'] : selected;
	const paths = new Set<string>();
	for (const directory of directories) {
		if (
			!/^(?:packages|tests|tools|bench)(?:\/|$)/u.test(directory) ||
			directory.split('/').some((part) => Ignored.has(part))
		) continue;
		const entry = await lstat(join(root, directory)).catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return undefined;
			throw error;
		});
		if (entry?.isFile() && isTestPath(directory)) paths.add(directory);
		if (!entry?.isDirectory()) continue;
		for await (
			const path of glob(TestPattern, {
				cwd: join(root, directory),
				exclude: [...Ignored].map((name) => `**/${name}/**`),
			})
		) paths.add(`${directory}/${path.split(sep).join('/')}`);
	}
	return [...paths].sort().map(classify);
}

/** Source suites include portable behavior and only the adapters their real runtime can execute. */
export function supports(file: TestFile, runtime: Runtime): boolean {
	return file.family === 'portable' || file.family === runtime ||
		(file.family === 'web-worker' && runtime !== 'node');
}

/** Normalize a caller-resolved repository path without allowing traversal outside the source roots. */
function testPath(filter: string): string {
	const path = filter.replaceAll('\\', '/').replace(/^\.\//u, '').replace(/\/$/u, '');
	if (path === '.') return path;
	if (path === '' || path.startsWith('/') || path.split('/').some((part) => part === '..' || part === '.')) {
		throw new TypeError(`Use a repository-relative test file or directory: ${filter}`);
	}
	return path;
}

/** Select exact files or directory prefixes, rejecting typos instead of silently running an empty suite. */
export function select(files: readonly TestFile[], filters: readonly string[]): readonly TestFile[] {
	if (filters.length === 0) return files;
	const selected = new Set<TestFile>();
	for (const filter of filters) {
		const path = testPath(filter);
		const matches = files.filter((file) => path === '.' || file.path === path || file.path.startsWith(`${path}/`));
		if (matches.length === 0) {
			throw new TypeError(
				`No selected test matches ${filter}. Run mise run test:list to inspect ownership.`,
			);
		}
		for (const match of matches) selected.add(match);
	}
	return [...selected].sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Let Deno discover whole packages. Its CLI ignore option replaces member exclusions,
 * so include every rejected package file, including the separately launched proxy.
 * Mixed resource trees and narrow file selections keep their exact admission list.
 */
export function denoTargets(
	files: readonly TestFile[],
	ordinary: readonly string[],
	selectors: readonly string[],
): readonly string[] {
	const all = selectors.length === 0 || selectors.includes('.');
	const roots = all ? ['packages'] : selectors;
	if (
		!roots.every((path) => /^packages(?:\/[a-z0-9-]+)?$/u.test(path)) ||
		!ordinary.some((path) => path.startsWith('packages/'))
	) return ordinary;
	const admitted = new Set(ordinary);
	const excluded = files.filter((file) => file.path.startsWith('packages/') && !admitted.has(file.path)).map((file) =>
		file.path
	);
	if (excluded.some((path) => path.includes(','))) return ordinary;
	const ignore = [...excluded, ...Array.from(Ignored, (name) => '**/' + name + '/**')];
	return ['--ignore=' + ignore.join(','), ...roots, ...ordinary.filter((path) => !path.startsWith('packages/'))];
}

/** The runtime partitions the admitted files. A separate proxy process belongs to shard one only. */
export function shard(command: string, value: string | undefined, files: number): { flag?: string; first: boolean } {
	if (value === undefined) return { first: true };
	if (command !== 'deno' && command !== 'node') throw new TypeError('Only Deno and Node source tests support --shard.');
	const match = /^([1-9]\d*)\/([1-9]\d*)$/u.exec(value);
	if (!match || Number(match[1]) > Number(match[2]) || Number(match[2]) > files) {
		throw new RangeError('Use --shard=INDEX/COUNT with 1 <= INDEX <= COUNT <= ' + files + ' test files.');
	}
	const flag = command === 'deno' ? '--shard=' : '--test-shard=';
	return { flag: flag + value, first: match[1] === '1' };
}
