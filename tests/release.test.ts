/** Keep npm/JSR version identity aligned while preserving authored manifest comments. @module */
import { describe, it } from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect } from '@std/expect';
import { independent } from '#tools/releases/independent.ts';
import { candidates } from '#tools/releases/candidates.ts';
import { jsrStatus, npmStatus, registryNotes } from '#tools/releases/github.ts';
import { jsrConfig, jsrMembers } from '#tools/releases/jsr.ts';
import { checkLinks } from '#tools/releases/links.ts';
import { prepareNotes } from '#tools/releases/first.ts';
import { versions } from '#tools/releases/versions.ts';

describe('GitHub release registry table', () => {
	it('lists every npm package and distinguishes published, pending and unverified JSR versions', async () => {
		const version = '0.1.0';
		const results = await Promise.all([
			jsrStatus({ name: '@okikio/duration', version }, async () => Response.json({ versions: { [version]: {} } })),
			jsrStatus({ name: '@okikio/workflow', version }, async () => new Response(null, { status: 404 })),
			jsrStatus({ name: '@okikio/utils', version }, async () => new Response(null, { status: 503 })),
			jsrStatus(
				{ name: '@okikio/result', version },
				async () => Response.json({ versions: { [version]: { yanked: true } } }),
			),
		]);
		const notes = registryNotes(results);
		expect(results.map(({ jsr }) => jsr)).toEqual(['published', 'missing', 'unknown', 'yanked']);
		expect(notes).toContain('**npm:** 4 public workspace packages. **JSR:** 1 of 4 verified.');
		expect(notes).toContain('[0.1.0](https://jsr.io/@okikio/duration@0.1.0)');
		expect(notes).toContain('[0.1.0](https://www.npmjs.com/package/@okikio/workflow/v/0.1.0) | Pending');
		expect(notes).toContain('[0.1.0](https://www.npmjs.com/package/@okikio/utils/v/0.1.0) | Could not verify');
		expect(notes).toContain('[0.1.0](https://www.npmjs.com/package/@okikio/result/v/0.1.0) | Pending');
	});

	it('distinguishes a missing npm version from a metadata or archive failure', async () => {
		const member = { name: '@okikio/utils', version: '0.2.0' };
		await expect(npmStatus(member, async () => new Response(null, { status: 404 }))).resolves.toBe('missing');
		await expect(npmStatus(member, async () => new Response(null, { status: 503 }))).resolves.toBe('unknown');
		const archive = 'https://registry.npmjs.org/@okikio/utils/-/utils-0.2.0.tgz';
		for (const [status, expected] of [[206, 'published'], [404, 'unknown']] as const) {
			await expect(npmStatus(member, async (url, init) => {
				if (url === archive) {
					expect(init?.headers).toEqual({ Range: 'bytes=0-0' });
					return new Response(null, { status });
				}
				expect(url).toBe('https://registry.npmjs.org/%40okikio%2Futils/0.2.0');
				return Response.json(member);
			})).resolves.toBe(expected);
		}
	});
});

/** Own a disposable repository partition; no assertion can write the actual package manifests. */
async function fixture() {
	await mkdir('.tmp/tests', { recursive: true });
	const root = await mkdtemp(resolve('.tmp/tests/release-'));
	await mkdir(resolve(root, 'packages/example'), { recursive: true });
	await writeFile(
		resolve(root, 'packages/example/package.json'),
		JSON.stringify({ name: '@example/owned', version: '1.2.3' }),
	);
	const path = resolve(root, 'packages/example/deno.jsonc');
	await writeFile(path, '{\n // Keep source publication intent.\n "name": "@example/owned", "version": "1.1.0",\n}\n');
	return { root, path, [Symbol.asyncDispose]: () => rm(root, { recursive: true }) };
}

describe('first beta changelogs', () => {
	it('separates internal migration notes from the beta without dropping continuation lines', async () => {
		await using scope = await fixture();
		const member = { name: '@example/owned', path: resolve(scope.root, 'packages/example') };
		const file = resolve(member.path, 'CHANGELOG.md');
		const heading = '# @example/owned\n\n';
		const history = '1.0.0 — 2026-11-07\n\n- Move the imports,\n  then migrate the database.\n';
		const beta = '## 0.0.1-beta — 2026-12-12\n\n- First test build.\n';
		await writeFile(file, heading + '## ' + history);
		prepareNotes([member], () => {
			expect(readFileSync(file, 'utf8')).toBe(heading);
			writeFileSync(file, heading + beta);
		});
		expect(await readFile(file, 'utf8')).toBe(heading + beta + '\n## Internal milestone ' + history);
	});

	it('restores the original notes when Sampo does not write the beta', async () => {
		await using scope = await fixture();
		const member = { name: '@example/owned', path: resolve(scope.root, 'packages/example') };
		const file = resolve(member.path, 'CHANGELOG.md');
		const source = '# @example/owned\n\n## 0.1.0\n\n- Read the old notes.\n';
		await writeFile(file, source);
		expect(() => prepareNotes([member], () => {})).toThrow('Missing beta notes');
		expect(await readFile(file, 'utf8')).toBe(source);
	});
});

describe('release version projection', () => {
	it('rejects drift, preserves JSONC, and synchronizes idempotently', async () => {
		await using scope = await fixture();
		await expect(versions(scope.root)).rejects.toThrow('differs');
		await versions(scope.root, true);
		const first = await readFile(scope.path, 'utf8');
		expect(first).toContain('// Keep source publication intent.');
		expect(first).toContain('1.2.3');
		await versions(scope.root);
		await versions(scope.root, true);
		expect(await readFile(scope.path, 'utf8')).toBe(first);
	});
	it('keeps stable and beta releases on their selected channels', async () => {
		await using scope = await fixture();
		const manifest = resolve(scope.root, 'packages/example/package.json');
		for (const version of ['0.0.1-beta', '0.0.1-beta.1', '0.1.0-beta']) {
			await writeFile(manifest, JSON.stringify({ name: '@example/owned', version }));
			await versions(scope.root, true);
			await versions(scope.root, false, 'beta');
			await expect(versions(scope.root, false, 'latest')).rejects.toThrow('Expected a stable version');
		}
		await writeFile(manifest, JSON.stringify({ name: '@example/owned', version: '0.1.0' }));
		await versions(scope.root, true);
		await versions(scope.root, false, 'latest');
		await expect(versions(scope.root, false, 'beta')).rejects.toThrow('Expected a 0.x beta version');
	});
	it('keeps hard breaks when preparing multiline Sampo notes for Git', async () => {
		await using scope = await fixture();
		const notes = resolve(scope.root, 'packages/example/CHANGELOG.md');
		const source = 'First line  \n  \n  \tcontinued\n  \n';
		await writeFile(notes, source);
		await expect(versions(scope.root)).rejects.toThrow('differs');
		expect(await readFile(notes, 'utf8')).toBe(source);
		await versions(scope.root, true);
		expect(await readFile(notes, 'utf8')).toBe('First line  \n\n      continued\n');
	});
	it('rejects name drift before writing a projection', async () => {
		await using scope = await fixture();
		const before = (await readFile(scope.path, 'utf8')).replace('@example/owned', '@example/other');
		await writeFile(scope.path, before);
		await expect(versions(scope.root, true)).rejects.toThrow('names differ');
		expect(await readFile(scope.path, 'utf8')).toBe(before);
	});
});

describe('npm candidate ownership', () => {
	it('rejects stale artifacts, the wrong registry, and publication redirects', async () => {
		await using scope = await fixture();
		const source = {
			name: '@example/owned',
			version: '1.2.3',
			publishConfig: { directory: '../../.tmp/artifacts/npm/example', linkDirectory: false },
		};
		await writeFile(resolve(scope.root, 'packages/example/package.json'), JSON.stringify(source));
		const directory = resolve(scope.root, '.tmp/artifacts/npm/example');
		await mkdir(directory, { recursive: true });
		const path = resolve(directory, 'package.json');
		const artifact = {
			name: source.name,
			version: '1.2.2',
			type: 'module',
			publishConfig: { registry: 'https://npm.pkg.github.com/' },
		};
		await writeFile(path, JSON.stringify(artifact));
		await expect(candidates(scope.root)).rejects.toThrow('identity differs');
		artifact.version = source.version;
		await writeFile(path, JSON.stringify(artifact));
		await expect(candidates(scope.root)).rejects.toThrow('rebuild the artifact for https://registry.npmjs.org/');
		artifact.publishConfig.registry = 'https://registry.npmjs.org/';
		await writeFile(path, JSON.stringify(artifact));
		await candidates(scope.root);
		await writeFile(
			path,
			JSON.stringify({ ...artifact, publishConfig: { ...artifact.publishConfig, directory: '../other' } }),
		);
		await expect(candidates(scope.root)).rejects.toThrow('publication redirect');
	});
});

describe('JSR repository links', () => {
	const entry = {
		scope: 'okikio',
		name: 'utils',
		isArchived: false,
		githubRepository: { owner: 'okikio', name: 'utils' },
	};

	it('looks up a linked package directly before its first release', async () => {
		await checkLinks(['@okikio/utils'], (url) => {
			expect(url).toBe('https://api.jsr.io/scopes/okikio/packages/utils');
			return Promise.resolve(Response.json({ ...entry, versionCount: 0 }));
		});
	});

	it('reports missing, archived and incorrectly linked names together', async () => {
		const responses = [
			new Response(null, { status: 404 }),
			Response.json({ ...entry, isArchived: true }),
			Response.json({ ...entry, name: 'http', githubRepository: null }),
			Response.json({ ...entry, name: 'hash', githubRepository: { owner: 'other', name: 'utils' } }),
		].values();
		await expect(checkLinks(['@okikio/sql', '@okikio/utils', '@okikio/http', '@okikio/hash'], () => {
			return Promise.resolve(responses.next().value!);
		})).rejects.toThrow(/sql is missing.*utils is archived.*http needs a link.*hash needs a link/su);
	});

	it('stops when the registry lookup fails or returns the wrong package', async () => {
		await expect(checkLinks(['@okikio/utils'], () => {
			return Promise.resolve(new Response(null, { status: 429 }));
		})).rejects.toThrow('HTTP 429');
		await expect(checkLinks(['@okikio/utils'], () => {
			return Promise.resolve(Response.json({ ...entry, name: 'http' }));
		})).rejects.toThrow('wrong package');
	});
});

describe('first JSR batch', () => {
	it('keeps root settings and removes the temporary workspace after use', async () => {
		await using scope = await fixture();
		const root = scope.root;
		const names =
			'collection dispose duration env schema sql result streams format telemetry context input pool scheduler worker hash runtime capability http query authz task workflow activity storage server hono utils'
				.split(' ');
		await writeFile(resolve(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
		await writeFile(resolve(root, 'package.json'), '{"private":true,"name":"root"}');
		await writeFile(resolve(root, 'packages/example/package.json'), '{"private":true,"name":"example"}');
		for (const name of names) {
			const directory = resolve(root, 'packages', name);
			await mkdir(directory);
			await writeFile(
				resolve(directory, 'package.json'),
				JSON.stringify({ name: `@okikio/${name}`, version: '0.0.1-beta' }),
			);
		}
		const source = { workspace: ['packages/*'], compilerOptions: { strict: true }, imports: { lib: './lib.ts' } };
		await writeFile(resolve(root, 'deno.jsonc'), JSON.stringify(source));
		const path = resolve(root, '.deno-beta.jsonc');
		{
			using config = jsrConfig(root, 'first');
			expect(config?.args).toEqual(['--config', path]);
			expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
				...source,
				workspace: names.slice(0, 20).sort().map((name) => `packages/${name}`),
			});
			expect(() => jsrConfig(root, 'first')).toThrow(/EEXIST/u);
		}
		await expect(readFile(path)).rejects.toThrow(/ENOENT/u);
		expect(jsrMembers(root, 'bootstrap').map(({ name }) => name)).toEqual(
			['collection', 'dispose', 'duration', 'env', 'result', 'schema'].map((name) => `@okikio/${name}`),
		);
		expect(jsrConfig(root, 'all')).toBeUndefined();
		expect(jsrMembers(root, 'all')).toHaveLength(28);
		await writeFile(
			resolve(root, 'packages/http/package.json'),
			JSON.stringify({
				name: '@okikio/http',
				dependencies: { '@okikio/task': 'workspace:*' },
			}),
		);
		expect(() => jsrMembers(root, 'first')).toThrow(/http needs @okikio\/task/u);
	});
});

describe('independent npm publication', () => {
	it('attempts every independent artifact, reports failures and restores the Sampo configuration', async () => {
		await using scope = await fixture();
		const config = resolve(scope.root, '.sampo/config.toml');
		await mkdir(resolve(scope.root, '.sampo'));
		const source = '[packages]\nignore = ["npm/root"]\n';
		await writeFile(config, source);
		const names = ['first', 'second', 'runtime', 'peer', 'optional'].map((value) => '@okikio/' + value);
		for (const [index, name] of names.entries()) {
			const directory = resolve(scope.root, '.tmp/artifacts/npm', name.split('/')[1]!);
			await mkdir(directory, { recursive: true });
			const key = ['dependencies', 'peerDependencies', 'optionalDependencies'][index - 2];
			await writeFile(
				resolve(directory, 'package.json'),
				JSON.stringify({
					name,
					...(key ? { [key]: { '@okikio/first': '0.0.1-beta' } } : { dependencies: { external: '1.0.0' } }),
				}),
			);
		}
		const attempted: string[] = [];
		expect(() =>
			independent(scope.root, names, (name) => {
				attempted.push(name);
				const current = readFileSync(config, 'utf8');
				expect(current).toContain('"npm/root"');
				for (const other of names) expect(current.includes('"npm/' + other + '"')).toBe(other !== name);
				return name === names[0] ? 1 : 0;
			})
		).toThrow('failed for @okikio/first');
		expect(attempted).toEqual(names.slice(0, 2));
		expect(await readFile(config, 'utf8')).toBe(source);
		expect(() =>
			independent(scope.root, names, () => {
				throw new Error('interrupted');
			})
		).toThrow('interrupted');
		expect(await readFile(config, 'utf8')).toBe(source);
		await writeFile(config, '[git]\nignore = []\n');
		expect(() => independent(scope.root, names, () => 0)).toThrow('exclusions');
	});
});
