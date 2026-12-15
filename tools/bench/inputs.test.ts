/** Measurement identity follows the actual source set while excluding generated and borrowed files. @module */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inputs } from './inputs.ts';

/** Own a small repository and all of its files until the test completes, including failed assertions. */
async function repository() {
	const directory = await mkdtemp(join(tmpdir(), 'utils-benchmark-inputs-'));
	/** Write admitted source or excluded output through the same real filesystem. */
	async function file(path: string, value: string): Promise<void> {
		const target = join(directory, path);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, value);
	}
	for (
		const path of [
			'deno.jsonc',
			'deno.lock',
			'package.json',
			'pnpm-lock.yaml',
			'pnpm-workspace.yaml',
			'mise.toml',
			'.mise/tasks/bench/run.sh',
			'.mise/tasks/prepare/challengers.sh',
			'mise.lock',
		]
	) await file(path, 'fixture configuration\n');
	await file('tools/mitata/run.ts', '// shared timing policy\n');
	await file('tools/mitata/package.json', '{"private":true}\n');
	return {
		directory,
		root: pathToFileURL(directory + sep),
		file,
		[Symbol.asyncDispose]: () => rm(directory, { recursive: true, force: true }),
	};
}

describe('benchmark input identity', () => {
	it('includes shared execution owners and workspace policy with stable sorted hashes', async () => {
		await using fixture = await repository();
		await fixture.file('tools/new-owner/source with space.ts', 'export const value = 1;\n');
		await fixture.file('.mise/tasks/bench/nested/record.py', 'native command\n');
		await fixture.file('tests/workflows/fixtures/evidence.ts', '// measured workflow fixture\n');
		await fixture.file('packages/hash/_wasm/packed/sha2.ts', 'export const text = "packed executable bytes";\n');
		const before = await inputs(fixture.root);
		expect(Object.keys(before)).toEqual(Object.keys(before).toSorted());
		for (const path of ['tools/mitata/run.ts', 'tools/mitata/package.json', 'pnpm-workspace.yaml']) {
			expect(before[path]).toMatch(/^[a-f0-9]{64}$/u);
		}
		expect(before['tools/new-owner/source with space.ts']).toBeDefined();
		expect(before['.mise/tasks/bench/nested/record.py']).toBeDefined();
		expect(before['tests/workflows/fixtures/evidence.ts']).toBeDefined();
		expect(before['packages/hash/_wasm/packed/sha2.ts']).toBeDefined();
		expect(await inputs(fixture.root)).toEqual(before);
		await fixture.file('pnpm-workspace.yaml', 'changed resolution policy\n');
		expect((await inputs(fixture.root))['pnpm-workspace.yaml']).not.toBe(before['pnpm-workspace.yaml']);
		await fixture.file('tests/workflows/fixtures/evidence.ts', '// changed measured workflow fixture\n');
		expect((await inputs(fixture.root))['tests/workflows/fixtures/evidence.ts'])
			.not.toBe(before['tests/workflows/fixtures/evidence.ts']);
	});

	it('detects changed, added, renamed and deleted execution source', async () => {
		await using fixture = await repository();
		const before = await inputs(fixture.root);
		await fixture.file('tools/mitata/run.ts', '// changed timing policy\n');
		expect((await inputs(fixture.root))['tools/mitata/run.ts']).not.toBe(before['tools/mitata/run.ts']);
		await fixture.file('tools/another/source.ts', 'export const value = 1;\n');
		const added = await inputs(fixture.root);
		expect(added['tools/another/source.ts']).toBeDefined();
		await rename(join(fixture.directory, 'tools/another/source.ts'), join(fixture.directory, 'tools/another/moved.ts'));
		const moved = await inputs(fixture.root);
		expect(moved['tools/another/source.ts']).toBeUndefined();
		expect(moved['tools/another/moved.ts']).toBe(added['tools/another/source.ts']);
		await rm(join(fixture.directory, 'tools/another/moved.ts'));
		expect((await inputs(fixture.root))['tools/another/moved.ts']).toBeUndefined();
	});

	it('excludes generated output, installed dependencies, tests and discovered symbolic links', async () => {
		await using fixture = await repository();
		const before = await inputs(fixture.root);
		for (const directory of ['node_modules', 'dist', '.artifacts', '.tmp']) {
			await fixture.file(`tools/${directory}/result.ts`, 'generated output\n');
		}
		await fixture.file('tools/mitata/run.test.ts', '// correctness test\n');
		await fixture.file('outside/borrowed.ts', '// outside the owned source set\n');
		await symlink(join(fixture.directory, 'outside'), join(fixture.directory, 'tools/linked'), 'dir');
		await symlink(join(fixture.directory, 'outside/borrowed.ts'), join(fixture.directory, 'tools/mitata/linked.ts'));
		expect(await inputs(fixture.root)).toEqual(before);
	});

	it('tracks consumer selection and archive bytes, and refuses missing required inputs', async () => {
		await using fixture = await repository();
		const archive = join(fixture.directory, '.tmp/consumer/package.tgz');
		await fixture.file('.tmp/consumer/package.tgz', 'archive bytes');
		await fixture.file('.tmp/consumer/archives.json', JSON.stringify([archive]));
		await fixture.file('.tmp/consumer/paths.json', '["@okikio/utils"]');
		const consumer = join(fixture.directory, '.tmp/consumer');
		const before = await inputs(fixture.root, consumer);
		expect(before[archive]).toBeDefined();
		expect(before[join(consumer, 'archives.json')]).toBeDefined();
		await fixture.file('.tmp/consumer/paths.json', '["@okikio/utils","@okikio/hash"]');
		expect((await inputs(fixture.root, consumer))[join(consumer, 'paths.json')])
			.not.toBe(before[join(consumer, 'paths.json')]);
		await fixture.file('.tmp/consumer/package.tgz', 'changed archive bytes');
		expect((await inputs(fixture.root, consumer))[archive]).not.toBe(before[archive]);
		await rm(join(consumer, 'paths.json'));
		await expect(inputs(fixture.root, consumer)).rejects.toMatchObject({ code: 'ENOENT' });
		await fixture.file('.tmp/consumer/paths.json', '["@okikio/utils"]');
		await rm(archive);
		await expect(inputs(fixture.root, consumer)).rejects.toMatchObject({ code: 'ENOENT' });
		await rm(join(fixture.directory, 'pnpm-workspace.yaml'));
		await expect(inputs(fixture.root)).rejects.toMatchObject({ code: 'ENOENT' });
	});
});
