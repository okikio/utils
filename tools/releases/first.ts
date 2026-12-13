/**
 * Prepare the first public beta. The versions already in source describe internal milestones.
 * Sampo owns the actual bump, changelogs, dependency ranges and prerelease history.
 * @module
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packages } from '../packages/source.ts';
import { versions } from './versions.ts';

/** Reset only an unreleased workspace in a disposable CI checkout. The version PR exposes every change for review. */
export async function firstBeta(root: string): Promise<void> {
	const members = packages(root);
	const changesets = join(root, '.sampo/changesets');
	if (members.length !== 28 || existsSync(join(root, '.sampo/prerelease'))) {
		throw new Error('Expected the 28 original public packages before their first beta.');
	}
	await versions(root);
	const updates = new Map<string, string>();
	for (const member of members) {
		const file = join(member.path, 'package.json');
		const source = readFileSync(file, 'utf8');
		const manifest = JSON.parse(source);
		if (!['0.1.0', '1.0.0'].includes(manifest.version)) {
			throw new Error(`${member.name} has left the internal version baseline. Review the release plan.`);
		}
		// Keep the workspace graph installable while Sampo enters prerelease mode.
		updates.set(
			file,
			source.replace(/"version": "(?:0\.1|1\.0)\.0"/u, '"version": "0.0.0"')
				.replaceAll(/"workspace:\^(?:0\.1|1\.0)\.0"/gu, '"workspace:^0.0.0"'),
		);
	}
	// There is no previous public API to bump from. Retain every note and package selection, but make
	// their first release a patch from zero. Never edit the prose or later prerelease changesets.
	for (const name of readdirSync(changesets)) {
		if (!name.endsWith('.md')) continue;
		const file = join(changesets, name);
		const source = readFileSync(file, 'utf8');
		const end = source.indexOf('\n---\n', 4);
		if (!source.startsWith('---\n') || end < 0) throw new Error(`Review the header in ${name}.`);
		updates.set(file, source.slice(0, end).replaceAll(/: (major|minor)$/gmu, ': patch') + source.slice(end));
	}
	const first = join(changesets, 'first-beta.md');
	if (existsSync(first)) throw new Error('A first-beta changeset already exists.');
	const names = members.map((member) => `npm/${member.name}`);
	const selection = names.map((name) => `'${name}': patch`).join('\n');
	updates.set(first, `---\n${selection}\n---\n\nPublish the first test release on npm and JSR.\n`);
	for (const [file, text] of updates) writeFileSync(file, text);
	const run = (args: string[]) => execFileSync('pnpm', ['exec', 'sampo', ...args], { cwd: root, stdio: 'inherit' });
	run(['pre', 'enter', 'beta', '--package', ...names]);
	prepareNotes(members, () => run(['release']));
	await versions(root, true);
	execFileSync('deno', ['install', '--lockfile-only', '--frozen-lockfile=false'], { cwd: root, stdio: 'inherit' });
	assertFirstBeta(root);
}

/**
 * Sampo treats the previous internal version as part of the first beta when we reset versions to zero.
 * It copies only the first line of each old bullet. Let it write a fresh beta section, then keep each
 * original migration guide below it with its internal version and date. Restore the old files on failure.
 */
export function prepareNotes(members: readonly { name: string; path: string }[], release: () => void): void {
	const saved = new Map<string, { source: string; heading: string; history: string }>();
	for (const member of members) {
		const file = join(member.path, 'CHANGELOG.md');
		if (!existsSync(file)) continue;
		const source = readFileSync(file, 'utf8');
		const heading = `# ${member.name}\n\n`;
		if (!source.startsWith(heading + '## ')) throw new Error(`Review the internal changelog in ${file}.`);
		saved.set(file, { source, heading, history: source.slice(heading.length) });
	}
	try {
		for (const [file, { heading }] of saved) writeFileSync(file, heading);
		release();
		for (const [file, { heading, history }] of saved) {
			const beta = readFileSync(file, 'utf8');
			if (!beta.startsWith(heading + '## 0.0.1-beta ')) throw new Error(`Missing beta notes in ${file}.`);
			const internal = history.replace(/^## /u, '## Internal milestone ');
			writeFileSync(file, beta.replace(/\n+$/u, '') + '\n\n' + internal);
		}
	} catch (error) {
		for (const [file, { source }] of saved) writeFileSync(file, source);
		throw error;
	}
}

/** Reject a mixed workspace before either registry job can publish it. */
export function assertFirstBeta(root: string): void {
	const members = packages(root);
	if (members.length !== 28) throw new Error('Expected 28 public packages for the first beta.');
	for (const member of members) {
		const manifest = JSON.parse(readFileSync(join(member.path, 'package.json'), 'utf8'));
		if (manifest.version !== '0.0.1-beta') throw new Error(`Expected ${member.name}@0.0.1-beta.`);
	}
}
