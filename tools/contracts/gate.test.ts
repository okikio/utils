/** Protect the base comparison: a breaking contract change must not merge without a new major version. */
import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as schema from '@okikio/schema';
import * as wire from '@okikio/schema/wire';
import * as contract from '@okikio/schema/contract';
import { files, gate } from './gate.ts';
import { render, write } from './mod.ts';

/** Base fixture: `name` is required and `count` is optional. */
const order = (version: number, shape: Record<string, schema.JsonReader<unknown, unknown>>) =>
	contract.define('test.order', version, wire.object(shape), { area: 'test' });

const base = order(1, { name: schema.string(), count: schema.optional(schema.number()) });

/** Breaking fixture: `count` becomes required, so an old writer that leaves it out now fails. */
const breaking = (version: number) => order(version, { name: schema.string(), count: schema.number() });

/** Additive fixture: a new optional field. */
const additive = order(1, {
	name: schema.string(),
	count: schema.optional(schema.number()),
	note: schema.optional(schema.string()),
});

const other = contract.define('test.other', 1, wire.object({ id: schema.string() }), { area: 'test' });

describe('tools/contracts gate', () => {
	it('fails on a breaking change that keeps the same major version', async () => {
		const result = gate(await render([base], 'a'), await render([breaking(1)], 'b'));
		expect(result.failures).toEqual([
			'test.order: breaking: input/properties/count field now required (needs version 2)',
		]);
	});

	it('passes the same breaking change with a new major version and reports it as a notice', async () => {
		const result = gate(await render([base], 'a'), await render([breaking(2)], 'b'));
		expect(result.failures).toEqual([]);
		expect(result.notices).toContain('test.order: breaking: input/properties/count field now required');
		expect(result.notices).toContain('test.order: new major version 2 (was 1).');
	});

	it('reports additive changes and new contracts as notices only', async () => {
		const result = gate(await render([base], 'a'), await render([additive, other], 'b'));
		expect(result.failures).toEqual([]);
		expect(result.notices).toContain('test.order: additive: input/properties/note field added');
		expect(result.notices).toContain('test.other: new contract at version 1.');
	});

	it('fails when a contract is removed or its version goes down', async () => {
		expect(gate(await render([base, other], 'a'), await render([base], 'b')).failures).toEqual([
			'test.other: the contract was removed.',
		]);
		expect(gate(await render([breaking(2)], 'a'), await render([base], 'b')).failures).toEqual([
			'test.order: the version went down from 2 to 1.',
		]);
	});

	it('has nothing to compare when the base has no contracts', async () => {
		const result = gate(new Map(), await render([base], 'b'));
		expect(result).toEqual({ failures: [], notices: ['test.order: new contract at version 1.'] });
	});

	it('reads the bundle of a git revision and of a folder', async () => {
		const repository = mkdtempSync(join(tmpdir(), 'contracts-gate-'));
		const git = (...args: string[]) =>
			execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], {
				cwd: repository,
				encoding: 'utf8',
			});
		try {
			git('init', '--quiet');
			write(join(repository, 'contracts'), await render([base], 'a'));
			git('add', 'contracts');
			git('commit', '--quiet', '-m', 'base');
			write(join(repository, 'contracts'), await render([breaking(1)], 'b'));
			const result = gate(files.git('HEAD', repository), files.folder(join(repository, 'contracts')));
			expect(result.failures).toHaveLength(1);
			expect(files.git('HEAD', repository, 'missing').size).toBe(0);
		} finally {
			rmSync(repository, { recursive: true, force: true });
		}
	});
});
