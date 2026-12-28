/** Publish one explicit registry target only after validating the clean source and tested artifacts. @module */
import process from 'node:process';
import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { jsrConfig } from './jsr.ts';
import { versions } from './versions.ts';
import { independent } from './independent.ts';
import { candidates, clean } from './candidates.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { values } = parseArgs({
	options: {
		target: { type: 'string' },
		check: { type: 'boolean' },
		help: { type: 'boolean' },
	},
});
if (values.help) {
	console.log('Usage: mise run release:publish -- --target npm|jsr [--check]. --check is a registry dry run.');
} else {
	const target = z.enum(['npm', 'jsr']).parse(values.target);
	if (!values.check) clean(root);
	const channel = z.enum(['latest', 'beta']).parse(process.env.RELEASE_CHANNEL || 'beta');
	const checkAll = values.check && !process.env.RELEASE_CHANNEL;
	await versions(root, false, checkAll ? undefined : channel);
	const changesets = new URL('../../.sampo/changesets/', import.meta.url);
	if (existsSync(changesets) && readdirSync(changesets).some((name) => name.endsWith('.md'))) {
		throw new Error('Prepare and merge the release versions before publishing pending changesets.');
	}
	if (target === 'npm') {
		const names = await candidates(root);
		const batch = z.enum(['all', 'independent']).parse(process.env.NPM_BATCH ?? 'all');
		const args = ['exec', 'sampo', 'publish', ...(values.check ? ['--dry-run'] : []), '--npm-args', '--tag', channel];
		process.exitCode = batch === 'all' ? run('pnpm', args) : independent(root, names, () => run('pnpm', args));
	} else {
		using config = jsrConfig(root, process.env.JSR_BATCH);
		process.exitCode = run('deno', [
			'publish',
			...(config?.args ?? []),
			'--frozen-lockfile',
			...(values.check ? ['--dry-run', '--allow-dirty'] : []),
		]);
	}
}

/** Continue past a registry rejection only for independent packages. Never continue after an interruption. */
function run(command: string, args: string[]): number {
	const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
	if (result.error) throw result.error;
	if (result.signal) throw new Error(`Publication stopped with ${result.signal}.`);
	return result.status ?? 1;
}
