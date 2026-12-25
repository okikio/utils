/** Exercise the real lint engines against a disposable project without installed skills. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import plugin from '@okikio/engineering-lint';
import { parse } from '@std/jsonc';

const enabled = Object.keys(JSON.parse(readFileSync('lint/oxlint.json', 'utf8')).rules);
const off = Object.keys(plugin.rules).map((name) => `okikio/${name}`).filter((name) => !enabled.includes(name)).sort();

test('both engines turn on the same rules', () => {
	const { exclude } = parse(readFileSync('deno.jsonc', 'utf8')).lint.rules;
	assert.deepEqual(exclude.filter((name) => name.startsWith('okikio/')).sort(), off);
});

test('both engines enforce all rules without guidance installed', () => {
	mkdirSync('.tmp', { recursive: true });
	const root = mkdtempSync('.tmp/lint-');
	try {
		const shared = 'node_modules/@okikio/engineering-lint';
		cpSync(shared, join(root, shared), { recursive: true, dereference: true });
		for (
			const path of [
				'lint/public-imports.mjs',
				'lint/portable.mjs',
				'lint/deno.mjs',
				'lint/oxlint.mjs',
				'lint/oxlint.json',
				'tools/testing/family.ts',
			]
		) {
			mkdirSync(dirname(join(root, path)), { recursive: true });
			copyFileSync(path, join(root, path));
		}
		writeFileSync(
			join(root, 'deno.json'),
			JSON.stringify({
				lint: {
					rules: { exclude: off },
					plugins: ['./lint/deno.mjs', './node_modules/@okikio/engineering-lint/plugin.js'],
				},
			}),
		);
		const existing = '/** Expected fixture value. */\nexport const existing = 1;\n' + '// fixture\n'.repeat(498);
		for (const [binary, ...args] of [['deno', 'lint'], ['oxlint', '--config', 'lint/oxlint.json']]) {
			/** Run from the consumer root so both plugins resolve through their actual relative paths. */
			const lint = (text, path = 'api.ts') => {
				mkdirSync(dirname(join(root, path)), { recursive: true });
				writeFileSync(join(root, path), text);
				const result = spawnSync(binary, [...args, path], { cwd: root, encoding: 'utf8' });
				if (result.error) throw result.error;
				return { status: result.status, log: result.stdout + result.stderr };
			};
			assert.match(lint(existing + '// 501\n').log, /file-size/);
			for (const file of ['packages/format/deno.jsonc', 'packages/format/package.json']) {
				assert.match(readFileSync(file, 'utf8'), /"\.\/csv"\s*:\s*"\.\/csv\/mod\.ts"/);
			}
			lint("export * from '@okikio/format/csv/mod.ts';\n");
			for (let i = 0; i < 2; i++) {
				const fix = spawnSync(binary, [...args, '--fix', 'api.ts'], { cwd: root, encoding: 'utf8' });
				assert.equal(fix.status, 0, fix.stderr + fix.stdout);
				assert.equal(readFileSync(join(root, 'api.ts'), 'utf8'), "export * from '@okikio/format/csv';\n");
			}
			const valid = lint(existing);
			assert.equal(valid.status, 0, valid.log);
			const invalid = lint(
				existing + [
					'export const added = 2;',
					'export * from "@okikio/format/csv/mod.ts";',
					'import("./.agents/skills/example.ts");',
				].join('\n'),
			);
			assert.equal(invalid.status, 1, invalid.log);
			for (const rule of ['export-docs', 'public-imports', 'no-skill-import', 'file-size']) {
				assert.ok(invalid.log.includes(rule), binary + ' missed ' + rule + '\n' + invalid.log);
			}
			for (
				const text of [
					"import { strictEqual } from 'node:assert';\nstrictEqual(1, 1);\n",
					"import { expect } from '@std/expect';\nexpect(1).toBe(1);\n",
					"import process from 'node:process';\nif (process.argv.includes('--check')) process.exit(0);\n",
				]
			) {
				const checked = lint(text, 'packages/example/work.bench.ts');
				assert.equal(checked.status, 1, checked.log);
				assert.match(checked.log, /benchmark-only/);
			}
			const measured = lint(
				"import { bench, do_not_optimize } from 'mitata';\nbench('work', () => do_not_optimize(1));\n",
				'packages/example/work.bench.ts',
			);
			assert.equal(measured.status, 0, measured.log);
			const source = 'void Deno.cwd();\n';
			const hostDependency = lint(source, 'packages/example/consumer.test.ts');
			assert.equal(hostDependency.status, 1, hostDependency.log);
			assert.match(hostDependency.log, /portable-test/);
			const computed = lint('void Deno["cwd"]();\n', 'packages/example/consumer_test.ts');
			assert.equal(computed.status, 1, computed.log);
			assert.match(computed.log, /portable-test/);
			for (
				const path of [
					'packages/runtime/deno/host.test.ts',
					'tests/compatibility.test.ts',
					'packages/example/fixtures/host.test.ts',
					'tools/host.ts',
				]
			) {
				const allowed = lint(source, path);
				assert.equal(allowed.status, 0, allowed.log);
			}
			const ambient = lint(
				'const stat: Deno.FileInfo | undefined = undefined;\nvoid stat;\n',
				'packages/example/consumer.test.ts',
			);
			assert.equal(ambient.status, 0, ambient.log);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
