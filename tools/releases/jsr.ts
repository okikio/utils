/** Keep the first JSR workspace within the creation quota while npm publishes its full graph. @module */
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from '@std/jsonc';
import { z } from 'zod';
import { type Package, packages } from '../packages/source.ts';

/** These eight need the next quota window. The umbrella imports all 27 focused packages. */
const deferred = new Set(['authz', 'task', 'workflow', 'activity', 'storage', 'server', 'hono', 'utils']);

/** Use the same selection for repository checks and the actual Deno invocation. */
export function jsrMembers(root: string, batch: string = 'all'): readonly Package[] {
	const members = packages(root);
	if (batch === 'all') return members;
	if (batch !== 'first') throw new Error('Expected JSR_BATCH to be first or all.');
	const selected = members.filter(({ name }) =>
		name.startsWith('@okikio/') && !deferred.has(name.slice('@okikio/'.length))
	);
	if (members.length !== 28 || selected.length !== 20) throw new Error('Review the first 20 JSR packages.');
	const local = new Set(members.map(({ name }) => name));
	const names = new Set(selected.map(({ name }) => name));
	for (const member of selected) {
		const manifest = JSON.parse(readFileSync(join(member.path, 'package.json'), 'utf8'));
		for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
			for (const [name, range] of Object.entries(manifest[field] ?? {})) {
				if ((local.has(name) || String(range).startsWith('workspace:')) && !names.has(name)) {
					throw new Error(`${member.name} needs ${name} in the first JSR batch.`);
				}
			}
		}
	}
	return selected;
}

/** Keep root-relative imports and compiler options. Never replace an existing file, even on a failed dry run. */
export function jsrConfig(
	root: string,
	batch: string = 'all',
): (Disposable & { readonly args: readonly string[] }) | undefined {
	if (batch === 'all') return undefined;
	const members = jsrMembers(root, batch);
	const config = z.looseObject({ workspace: z.array(z.string()) }).parse(
		parse(readFileSync(join(root, 'deno.jsonc'), 'utf8')),
	);
	config.workspace = members.map(({ directory }) => directory);
	const path = join(root, '.deno-beta.jsonc');
	writeFileSync(path, JSON.stringify(config), { flag: 'wx' });
	return { args: ['--config', path], [Symbol.dispose]: () => unlinkSync(path) };
}
