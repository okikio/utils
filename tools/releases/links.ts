/** Check public JSR package settings before the selected source upload. @module */
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { jsrMembers } from './jsr.ts';

/** Unpublished names can already have a repository link. Version counts do not establish permission. */
const ScopeSchema = z.object({
	total: z.number().int().nonnegative(),
	items: z.array(z.object({
		scope: z.literal('okikio'),
		name: z.string(),
		isArchived: z.boolean(),
		githubRepository: z.object({ owner: z.string(), name: z.string() }).nullable(),
	})),
});

/** Report every affected name so the owner can fix the scope in one visit. */
export function checkLinks(names: readonly string[], response: unknown): void {
	const { total, items } = ScopeSchema.parse(response);
	if (total !== items.length) throw new Error('Incomplete JSR scope listing. Check the page limit before publishing.');
	const entries = new Map(items.map((item) => [`@${item.scope}/${item.name}`, item]));
	const issues: string[] = [];
	for (const name of names) {
		const entry = entries.get(name);
		if (!entry) issues.push(`${name} is missing`);
		else if (entry.isArchived) issues.push(`${name} is archived`);
		else if (entry.githubRepository?.owner !== 'okikio' || entry.githubRepository.name !== 'utils') {
			issues.push(`${name} needs a link to okikio/utils`);
		}
	}
	if (issues.length) throw new Error(`Check https://jsr.io/@okikio before publishing.\n${issues.join('\n')}`);
}

if (import.meta.main) {
	const members = jsrMembers(fileURLToPath(new URL('../../', import.meta.url)), process.env.JSR_BATCH);
	const response = await fetch('https://api.jsr.io/scopes/okikio/packages?limit=100', {
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok) throw new Error(`JSR scope lookup failed with HTTP ${response.status}.`);
	checkLinks(members.map((member) => member.name), await response.json());
	console.log(`Verified ${members.length} public JSR links to okikio/utils.`);
}
