/** Record a workspace release on GitHub after checking its public registry artifacts. @module */
import { argv, env } from 'node:process';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { npmRegistry } from './candidates.ts';

interface PackageVersion {
	readonly name: string;
	readonly version: string;
	readonly private?: boolean;
}

interface RegistryStatus {
	readonly package: PackageVersion;
	readonly jsr: 'published' | 'missing' | 'yanked' | 'unknown';
}

const scope = '@okikio/';
const umbrella = `${scope}utils`;
const versionPattern = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/u;
const marker = '<!-- utils-registry-release -->';

function git(...args: string[]): string {
	return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function manifest(revision: string, directory: string): PackageVersion {
	return JSON.parse(git('show', `${revision}:packages/${directory}/package.json`));
}

/** Select the highest version tag present in this checkout and reachable from HEAD. */
export function latestTag(): string {
	const tag =
		git('-c', 'versionsort.suffix=-', 'tag', '--merged', 'HEAD', '--sort=-version:refname', '--list', `${umbrella}-v*`)
			.split('\n')[0];
	if (!tag) {
		throw new Error(
			'No reachable Utils release tag. Fetch the release tags and use a checkout that contains the release.',
		);
	}
	return tag;
}

/** Use the tagged manifests for both the GitHub release record and the local registry report. */
export function taggedRelease(tag: string) {
	const prefix = `${umbrella}-v`;
	if (!tag.startsWith(prefix) || !versionPattern.test(tag.slice(prefix.length))) {
		throw new Error('Expected an existing @okikio/utils version tag.');
	}
	const revision = git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`);
	git('merge-base', '--is-ancestor', revision, 'HEAD');
	const { version } = manifest(revision, 'utils');
	if (tag !== `${prefix}${version}`) throw new Error(`${tag} disagrees with the tagged Utils manifest.`);
	const members = git('ls-tree', '-d', '--name-only', `${revision}:packages`).split('\n')
		.map((directory) => manifest(revision, directory)).filter((member) => !member.private);
	for (const member of members) {
		if (!/^@okikio\/[a-z][a-z0-9-]*$/u.test(member.name) || !versionPattern.test(member.version)) {
			throw new Error(`Invalid release identity in a manifest at ${revision}.`);
		}
	}
	return { revision, version, members };
}

/** Require both npm metadata and a downloadable tarball before advertising a package. */
export async function npmStatus(member: PackageVersion, lookup = fetch): Promise<'published' | 'missing' | 'unknown'> {
	const version = encodeURIComponent(member.version);
	try {
		const metadata = await lookup(`${npmRegistry}${encodeURIComponent(member.name)}/${version}`, {
			signal: AbortSignal.timeout(12_000),
		});
		if (!metadata.ok) {
			await metadata.body?.cancel();
			return metadata.status === 404 ? 'missing' : 'unknown';
		}
		const published: PackageVersion = await metadata.json();
		if (published.name !== member.name || published.version !== member.version) return 'unknown';
		const file = member.name.slice(scope.length);
		const tarball = await lookup(`${npmRegistry}${member.name}/-/${file}-${version}.tgz`, {
			headers: { Range: 'bytes=0-0' },
			signal: AbortSignal.timeout(12_000),
		});
		await tarball.body?.cancel();
		return tarball.ok ? 'published' : 'unknown';
	} catch {
		return 'unknown';
	}
}

/** Distinguish an unpublished JSR version from an unavailable registry response. */
export async function jsrStatus(member: PackageVersion, lookup = fetch): Promise<RegistryStatus> {
	try {
		const response = await lookup(`https://jsr.io/${member.name}/meta.json`, { signal: AbortSignal.timeout(12_000) });
		if (!response.ok) {
			await response.body?.cancel();
			return { package: member, jsr: response.status === 404 ? 'missing' : 'unknown' };
		}
		const metadata: { versions: Record<string, { yanked?: boolean }> } = await response.json();
		const release = metadata.versions[member.version];
		if (release === undefined) return { package: member, jsr: 'missing' };
		return { package: member, jsr: release.yanked ? 'yanked' : 'published' };
	} catch {
		return { package: member, jsr: 'unknown' };
	}
}

/** Link each published version directly and leave unverified JSR versions unlinked. */
export function registryNotes(results: readonly RegistryStatus[]): string {
	const count = results.filter(({ jsr }) => jsr === 'published').length;
	const rows = results.map(({ package: { name, version }, jsr }) => {
		const npm = `[${version}](https://www.npmjs.com/package/${name}/v/${version})`;
		let source = 'Pending';
		if (jsr === 'published') source = `[${version}](https://jsr.io/${name}@${version})`;
		else if (jsr === 'unknown') source = 'Could not verify';
		return `| \`${name}\` | ${npm} | ${source} |`;
	});
	return [
		`**npm:** ${results.length} public workspace packages. **JSR:** ${count} of ${results.length} verified.`,
		'',
		'| Package | npm | JSR |',
		'| --- | --- | --- |',
		...rows,
	].join('\n');
}

async function main(): Promise<void> {
	const preview = argv.includes('--check');
	const requested = argv.slice(2).find((argument) => argument !== '--check');
	const tag = requested || `${umbrella}-v${manifest('HEAD', 'utils').version}`;
	const { revision, version, members } = taggedRelease(tag);

	// Registry metadata can appear before the archive can be downloaded. Retry
	// missing npm artifacts while keeping the completed checks for this run.
	let pending = members;
	const deadline = Date.now() + 8 * 60_000;
	while (pending.length) {
		const found = await Promise.all(pending.map((member) => npmStatus(member)));
		pending = pending.filter((_, index) => found[index] !== 'published');
		if (!pending.length) break;
		const names = pending.map((member) => member.name).join(', ');
		if (Date.now() >= deadline) throw new Error(`npm downloads are unavailable for ${names}.`);
		console.log(`Waiting for npm downloads for ${names}.`);
		await delay(15_000);
	}

	const repository = env.GITHUB_REPOSITORY;
	if (!repository || !/^[\w.-]+\/[\w.-]+$/u.test(repository)) throw new Error('Expected GITHUB_REPOSITORY.');
	const source = `https://github.com/${repository}`;
	const notes = [
		marker,
		await Promise.all(members.map((member) => jsrStatus(member))).then(registryNotes),
		'',
		`For npm installation, see the [JSR compatibility registry setup](${source}/blob/${revision}/docs/maintenance/02-packaging.md#npm-registry-setup).`,
		`See the [Utils changelog](${source}/blob/${revision}/packages/utils/CHANGELOG.md) for changes and migration notes.`,
		'',
	].join('\n');
	if (preview) {
		console.log(notes);
		return;
	}

	const token = env.GH_TOKEN;
	if (!token) throw new Error('Expected GH_TOKEN for GitHub release records.');
	const response = await fetch(`https://api.github.com/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`, {
		headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
		signal: AbortSignal.timeout(15_000),
	});
	const existing: { body?: string } | undefined = response.ok ? await response.json() : undefined;
	if (!response.ok) {
		await response.body?.cancel();
		if (response.status !== 404) throw new Error(`GitHub release lookup failed (${response.status}).`);
	}
	// A later JSR batch may update these notes. Leave hand-written releases alone.
	if (existing && (!existing.body?.startsWith(marker) || existing.body.trim() === notes.trim())) return;
	await mkdir('.tmp/releases', { recursive: true });
	const file = '.tmp/releases/utils.md';
	await writeFile(file, notes);
	execFileSync('gh', [
		'release',
		existing ? 'edit' : 'create',
		tag,
		'--repo',
		repository,
		'--notes-file',
		file,
		...(existing
			? []
			: ['--verify-tag', '--title', `Utils ${version}`, ...(version.includes('-') ? ['--prerelease'] : [])]),
	], { stdio: 'inherit' });
}

if (import.meta.main) await main();
