/** Copy a tagged npm release to GitHub Packages using the original public archives. @module */
import { argv, env } from 'node:process';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { npmRegistry } from './candidates.ts';

interface Manifest {
	readonly name: string;
	readonly version: string;
	readonly private?: boolean;
}

interface Release extends Manifest {
	readonly dist: { readonly integrity?: string; readonly tarball: string };
}

const githubRegistry = 'https://npm.pkg.github.com/';

function git(...args: string[]): string {
	return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

/** Select the released names and versions from protected main history. */
function members(tag: string): Manifest[] {
	if (!/^@okikio\/utils-v\d+\.\d+\.\d+(?:-[\w.-]+)?$/u.test(tag)) {
		throw new Error('Select an existing @okikio/utils release tag.');
	}
	const revision = git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`);
	git('merge-base', '--is-ancestor', revision, 'HEAD');
	const releases: Manifest[] = git('ls-tree', '-d', '--name-only', `${revision}:packages`).split('\n')
		.map((directory) => JSON.parse(git('show', `${revision}:packages/${directory}/package.json`)))
		.filter((manifest: Manifest) => !manifest.private);
	if (!releases.some(({ name, version }) => name === '@okikio/utils' && tag === `${name}-v${version}`)) {
		throw new Error('The release tag disagrees with the Utils version in its manifests.');
	}
	return releases;
}

async function lookup(registry: string, member: Manifest, token?: string): Promise<Release | undefined> {
	const name = encodeURIComponent(member.name);
	const response = await fetch(`${registry}${name}`, {
		headers: token ? { Authorization: `Bearer ${token}` } : {},
		signal: AbortSignal.timeout(15_000),
	});
	if (response.status === 404) {
		await response.body?.cancel();
		return undefined;
	}
	if (!response.ok) {
		await response.body?.cancel();
		throw new Error(`${registry} returned ${response.status} for ${member.name}.`);
	}
	const metadata: { versions: Record<string, Release> } = await response.json();
	const release = metadata.versions[member.version];
	if (release && (release.name !== member.name || release.version !== member.version)) {
		throw new Error(`${registry} returned an inconsistent identity for ${member.name}@${member.version}.`);
	}
	return release;
}

function integrity(bytes: Buffer): string {
	return `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
}

/** Verify the archive before uploading it or accepting an existing GitHub version. */
async function download(registry: string, release: Release, token?: string): Promise<Buffer> {
	const url = new URL(release.dist.tarball);
	if (url.origin !== new URL(registry).origin) {
		throw new Error(`Unexpected archive origin for ${release.name}@${release.version}.`);
	}
	const response = await fetch(url, {
		headers: token ? { Authorization: `Bearer ${token}` } : {},
		signal: AbortSignal.timeout(30_000),
	});
	if (!response.ok) {
		await response.body?.cancel();
		throw new Error(`${registry} archive returned ${response.status} for ${release.name}@${release.version}.`);
	}
	return Buffer.from(await response.arrayBuffer());
}

async function main(): Promise<void> {
	const [tag = '', mode] = argv.slice(2);
	const check = mode === '--check';
	const token = env.NODE_AUTH_TOKEN;
	if (!check && !token) throw new Error('GitHub Packages publication requires NODE_AUTH_TOKEN.');
	const releases = members(tag);
	// Validate the full release before uploading any archive. A missing npm download can be retried
	// after registry propagation without moving the source tag or starting a new public release.
	const archives = await Promise.all(releases.map(async (member) => {
		const release = await lookup(npmRegistry, member);
		if (!release) throw new Error(`Public npm does not list ${member.name}@${member.version}.`);
		const bytes = await download(npmRegistry, release);
		const checksum = integrity(bytes);
		if (checksum !== release.dist.integrity) {
			throw new Error(`Public npm integrity mismatch for ${member.name}@${member.version}.`);
		}
		return { member, bytes, checksum };
	}));
	if (check) {
		console.log(`Verified ${archives.length} public npm archives for ${tag}.`);
		return;
	}

	const directory = await mkdtemp(join(tmpdir(), 'utils-mirror-'));
	try {
		await writeFile(join(directory, '.npmrc'), '//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n');
		for (const { member, bytes, checksum } of archives) {
			const version = `${member.name}@${member.version}`;
			let published = await lookup(githubRegistry, member, token);
			if (!published) {
				const file = join(directory, 'package.tgz');
				await writeFile(file, bytes);
				execFileSync('npm', [
					'publish',
					file,
					`--registry=${githubRegistry}`,
					`--tag=${member.version.includes('-') ? 'beta' : 'latest'}`,
					'--ignore-scripts',
					'--provenance=false',
					'--loglevel=warn',
				], { cwd: directory, stdio: 'inherit' });
				for (let retry = 0; !published && retry < 5; retry++) {
					published = await lookup(githubRegistry, member, token);
					if (!published) await delay(3_000);
				}
			}
			if (!published || integrity(await download(githubRegistry, published, token)) !== checksum) {
				throw new Error(`GitHub Packages could not verify the original npm archive for ${version}.`);
			}
			console.log(`Verified ${version} on GitHub Packages.`);
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

if (import.meta.main) await main();
