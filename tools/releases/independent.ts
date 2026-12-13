/** Let independent npm releases proceed even when a sibling lacks a trusted publisher. @module */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const DependenciesSchema = z.record(z.string(), z.string()).optional();
const ManifestSchema = z.object({
	name: z.string().startsWith('@okikio/'),
	dependencies: DependenciesSchema,
	optionalDependencies: DependenciesSchema,
	peerDependencies: DependenciesSchema,
});

/**
 * Read the tested artifacts. A package with any internal runtime edge needs the normal ordered release.
 * This deliberately excludes even optional edges and peers. No registry lookup can change the selection.
 */
export function independent(root: string, names: readonly string[], publish: (name: string) => number): number {
	const selected = names.filter((name) => {
		const file = join(root, '.tmp/artifacts/npm', name.slice('@okikio/'.length), 'package.json');
		const manifest = ManifestSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
		if (manifest.name !== name) throw new Error(`Expected an artifact for ${name}.`);
		const dependencies = { ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies };
		return !Object.keys(dependencies).some((key) => key.startsWith('@okikio/'));
	});
	if (!selected.length) throw new Error('No independent npm packages found.');

	// Sampo 0.24 selects its publish plan through the workspace ignore list. Keep the existing exclusions
	// and restore the exact file even if Sampo fails. Run this only in a dedicated release checkout.
	const file = join(root, '.sampo/config.toml');
	const source = readFileSync(file, 'utf8');
	const marker = /^\[packages\]\r?\n(?:#[^\n]*\n)*ignore = \[/gmu;
	if (source.match(marker)?.length !== 1) throw new Error('Review the Sampo package exclusions before publishing.');
	const failed: string[] = [];
	try {
		for (const name of selected) {
			const excluded = names.filter((other) => other !== name).map((other) => JSON.stringify('npm/' + other) + ', ');
			writeFileSync(file, source.replace(marker, (start) => start + excluded.join('')));
			if (publish(name) !== 0) failed.push(name);
		}
	} finally {
		writeFileSync(file, source);
	}
	if (failed.length) throw new Error(`Independent npm publication failed for ${failed.join(', ')}.`);
	return 0;
}
