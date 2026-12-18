import { describe, it } from 'node:test';
import '@okikio/dispose/polyfill';
import { expect } from '@std/expect';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, denoTargets, discover, select, shard, supports, usesBrowser } from '#tools/testing/discover.ts';

describe('test discovery', () => {
	it('automatically admits a new package test without executing fixtures or following dependency links', async () => {
		await using cleanup = new AsyncDisposableStack();
		const temporary = new URL('../../.tmp/', import.meta.url);
		await mkdir(temporary, { recursive: true });
		const root = await mkdtemp(fileURLToPath(new URL('test-discovery-', temporary)));
		cleanup.defer(() => rm(root, { recursive: true, force: true }));
		for (
			const directory of [
				'packages/example/fixtures',
				'packages/example/.tmp',
				'tests',
				'tools',
				'bench',
				'node_modules',
			]
		) {
			await mkdir(join(root, directory), { recursive: true });
		}
		await writeFile(
			join(root, 'packages/example/new.test.ts'),
			'throw new Error("discovery must not execute source");',
		);
		await writeFile(join(root, 'packages/example/fixtures/ignored.test.ts'), '');
		// A retained diagnostic can resemble a test but must never join authored suites.
		await writeFile(join(root, 'packages/example/.tmp/ignored.test.ts'), 'throw new Error("temporary diagnostic");');
		await writeFile(join(root, 'node_modules/ignored.test.ts'), '');
		await symlink(join(root, 'node_modules'), join(root, 'packages/example/dependency'), 'dir');

		const files = await discover(root);

		expect(files.map((file) => file.path)).toEqual(['packages/example/new.test.ts']);
		for (const runtime of ['deno', 'node', 'bun'] as const) expect(supports(files[0]!, runtime)).toBe(true);
		await writeFile(join(root, 'tests/composition.test.ts'), '');
		expect(await discover(root, ['packages/example'])).toEqual(files);
		expect(await discover(root, ['packages/example/new.test.ts'])).toEqual(files);
		expect(await discover(root, ['packages/example/dependency'])).toEqual([]);
		expect(await discover(root, ['packages/example/fixtures'])).toEqual([]);
		expect(await discover(root, ['.'])).toHaveLength(2);
	});

	it('keeps PostgreSQL, container and compiler fixtures out of ordinary runtime tests', () => {
		const files = [
			'packages/storage/queue/postgres.test.ts',
			'packages/storage/state/postgres.test.ts',
			'tests/workflows/recovery.test.ts',
			'tests/workflows/containers.test.ts',
			'tests/workflows/streaming/load.containers.test.ts',
			'tests/workflows/postgres/failover.containers.test.ts',
			'tests/workflows/postgres/leases.containers.test.ts',
			'tests/workflows/postgres/soak.test.ts',
			'tests/sql/mod.postgres.test.ts',
			'tests/workflows/duplex/browser.test.ts',
			'packages/input/types.test.ts',
		].map(classify);
		expect(files.map((file) => file.family)).toEqual([
			'postgres',
			'postgres',
			'postgres',
			'containers',
			'containers',
			'containers',
			'containers',
			'soak',
			'postgres',
			'containers',
			'types',
		]);
		for (const runtime of ['deno', 'node', 'bun'] as const) {
			expect(files.some((file) => supports(file, runtime))).toBe(false);
		}
	});

	it('reads the resource from the file name, not from a list', () => {
		expect(classify('packages/example/store.postgres.test.ts').family).toBe('postgres');
		expect(classify('tests/example/proxy.containers.test.ts').family).toBe('containers');
		expect(usesBrowser('tests/example/browser.test.ts')).toBe(true);
		// A module named after the resource is not a resource test unless the name ends in that token.
		expect(classify('packages/query/postgres.compile.test.ts').family).toBe('portable');
		expect(classify('packages/example/postgresql.test.ts').family).toBe('portable');
	});

	it('rejects a mistyped or escaping selection while preserving deterministic directory selection', () => {
		const files = ['packages/context/view.test.ts', 'packages/context/state/mod.test.ts', 'packages/input/keys.test.ts']
			.map(classify);
		expect(select(files, ['./packages/context/']).map((file) => file.path)).toEqual([
			'packages/context/state/mod.test.ts',
			'packages/context/view.test.ts',
		]);
		expect(() => select(files, ['packages/contxt'])).toThrow(TypeError);
		expect(() => select(files, ['../packages/context'])).toThrow(TypeError);
		expect(select(files, ['.'])).toHaveLength(files.length);
	});

	it('deals sorted files across shards so each file runs exactly once', () => {
		const files = ['d', 'a', 'e', 'c', 'b'].map((name) => classify(`tests/workflows/${name}.test.ts`));
		const parts = [1, 2, 3].map((index) => shard(files, index, 3).map((file) => file.path.slice(16, 17)));
		expect(parts).toEqual([['a', 'd'], ['b', 'e'], ['c']]);
		expect(shard(files, 1, 1).map((file) => file.path)).toEqual(files.map((file) => file.path).toSorted());
	});

	it('rejects a shard outside 1..total', () => {
		for (const [index, total] of [[0, 3], [4, 3], [1, 0], [1.5, 3]]) {
			expect(() => shard([], index!, total!)).toThrow(RangeError);
		}
	});
});

it('delegates whole packages to Deno without widening mixed suites or file selections', () => {
	const paths = [
		'packages/example/mod.test.ts',
		'packages/example/types.test.ts',
		'packages/runtime/deno/proxy.network.test.ts',
		'tests/docs.test.ts',
	];
	const files = paths.map(classify);
	const ordinary = [paths[0]!, paths[3]!];
	const [ignore, ...targets] = denoTargets(files, ordinary, []);
	expect(targets).toEqual(['packages', paths[3]]);
	expect(ignore).toContain(paths[1]!);
	expect(ignore).toContain(paths[2]!);
	expect(ignore).toContain('**/fixtures/**');
	expect(denoTargets(files, ordinary, [paths[0]!])).toEqual(ordinary);
});
