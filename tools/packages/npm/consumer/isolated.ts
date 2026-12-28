/** Test direct installs using only the dependency graph declared by each packed package. @module */
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { command } from '../command.ts';
import type { SourceType } from '../source.ts';

/**
 * Only the requested package is a direct dependency. A pnpm override selects a local archive when
 * a package declares that dependency. The isolated linker keeps unrelated workspace imports out of reach.
 */
export async function isolated(workspace: SourceType, archives: readonly string[]): Promise<void> {
	const overrides: Record<string, string> = {};
	for (const member of workspace.manifests.values()) {
		const file = archives.find((path) =>
			path.endsWith(`${member.name.slice(1).replace('/', '-')}-${member.version}.tgz`)
		);
		if (!file) throw new Error(`Missing archive for ${member.name}@${member.version}.`);
		overrides[member.name] = `file:${file}`;
	}
	for (const name of ['@okikio/server', '@okikio/workflow', '@okikio/utils']) {
		const directory = await mkdtemp(resolve(tmpdir(), 'okikio-single-'));
		const manifest = { private: true, type: 'module', dependencies: { [name]: overrides[name] } };
		await writeFile(resolve(directory, 'package.json'), JSON.stringify(manifest));
		await writeFile(resolve(directory, '.npmrc'), '@jsr:registry=https://npm.jsr.io\n');
		await writeFile(
			resolve(directory, 'pnpm-workspace.yaml'),
			JSON.stringify({
				overrides,
				nodeLinker: 'isolated',
				hoist: false,
				autoInstallPeers: false,
			}),
		);
		command(workspace, 'pnpm', ['install', '--ignore-scripts', '--no-frozen-lockfile'], directory);
		const entries: string[] = [name];
		if (name === '@okikio/server') entries.push(`${name}/gateway`);
		if (name === '@okikio/utils') entries.push(`${name}/sql`, `${name}/server/gateway`, `${name}/workflow`);
		command(workspace, 'node', [
			'--input-type=module',
			'--eval',
			'for (const path of process.argv.slice(1)) await import(path)',
			...entries,
		], directory);
	}
}
