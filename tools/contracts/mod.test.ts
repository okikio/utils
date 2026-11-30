import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalog, check, list, render, write } from './mod.ts';

describe('tools/contracts', () => {
	it('finds no difference right after an export, with any recorded commit', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'contracts-'));
		try {
			write(folder, await render(catalog, 'a'));
			expect(await check(folder)).toEqual([]);
			expect(list(folder)).toContain('index.json');
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});

	it('reports a changed, missing or extra file and classifies the contract change', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'contracts-'));
		try {
			write(folder, await render(catalog, 'a'));
			const path = join(folder, 'capability/session/capability.session.policy.json');
			const document = JSON.parse(readFileSync(path, 'utf8'));
			document.directions.input.properties.leaseMs.minimum = 1;
			writeFileSync(path, `${JSON.stringify(document, null, '\t')}\n`);
			rmSync(join(folder, 'capability/meter/capability.meter.reading.json'));
			writeFileSync(join(folder, 'extra.json'), '{}\n');
			const problems = await check(folder);
			expect(problems).toContain('capability/session/capability.session.policy.json is not current.');
			expect(problems).toContain('  breaking: input/properties/leaseMs minimum changed');
			expect(problems).toContain('capability/meter/capability.meter.reading.json is missing.');
			expect(problems).toContain('extra.json is not exported by any contract.');
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
});
