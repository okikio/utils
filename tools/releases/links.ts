/** Check public JSR package settings before the selected source upload. @module */
import { env } from 'node:process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { jsrMembers } from './jsr.ts';

const PackageSchema = z.object({
	scope: z.literal('okikio'),
	name: z.string(),
	isArchived: z.boolean(),
	githubRepository: z.object({ owner: z.string(), name: z.string() }).nullable(),
});

/** Read the package directly so registered names with zero published versions are visible. */
export async function linkIssue(name: string, lookup = fetch): Promise<string | undefined> {
	const path = name.slice('@okikio/'.length);
	const response = await lookup(`https://api.jsr.io/scopes/okikio/packages/${encodeURIComponent(path)}`, {
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok) {
		await response.body?.cancel();
		if (response.status === 404) return 'is missing';
		throw new Error(`JSR lookup for ${name} failed with HTTP ${response.status}.`);
	}
	const entry = PackageSchema.parse(await response.json());
	if (`@${entry.scope}/${entry.name}` !== name) throw new Error(`JSR returned the wrong package for ${name}.`);
	if (entry.isArchived) return 'is archived';
	if (entry.githubRepository?.owner !== 'okikio' || entry.githubRepository.name !== 'utils') {
		return 'needs a link to okikio/utils';
	}
}

/** Require every package in the selected publish batch to have an active repository link. */
export async function checkLinks(names: readonly string[], lookup = fetch): Promise<void> {
	const issues: string[] = [];
	for (const name of names) {
		const issue = await linkIssue(name, lookup);
		if (issue) issues.push(`${name} ${issue}`);
	}
	if (issues.length) throw new Error(`Check https://jsr.io/@okikio before publishing.\n${issues.join('\n')}`);
}

if (import.meta.main) {
	const members = jsrMembers(fileURLToPath(new URL('../../', import.meta.url)), env.JSR_BATCH);
	await checkLinks(members.map((member) => member.name));
	console.log(`Verified ${members.length} public JSR links to okikio/utils.`);
}
