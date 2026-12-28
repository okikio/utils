/** Report what a tagged Utils release still needs on the public registries. @module */
import { jsrStatus, latestTag, npmStatus, taggedRelease } from './github.ts';
import { linkIssue } from './links.ts';

/** A failed settings lookup provides no evidence that the package needs to be created or linked. */
async function linkStatus(name: string) {
	try {
		return { issue: await linkIssue(name) };
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
}

async function main(args: readonly string[]): Promise<number> {
	if (args.length === 1 && args[0] === '--help') {
		console.log('Usage: mise run release:status [-- @okikio/utils-vVERSION]');
		return 0;
	}
	if (args.length > 1) throw new Error('Pass at most one Utils release tag.');
	const tag = args[0] ?? latestTag();
	const { members, revision, version } = taggedRelease(tag);
	console.log(`Utils release ${tag} (${revision.slice(0, 12)})`);
	const rows = await Promise.all(members.map(async (member) => {
		const [npm, { jsr }, link] = await Promise.all([npmStatus(member), jsrStatus(member), linkStatus(member.name)]);
		return { package: `${member.name}@${member.version}`, npm, jsr, link };
	}));

	const npmPublished = rows.filter(({ npm }) => npm === 'published').length;
	const jsrPublished = rows.filter(({ jsr }) => jsr === 'published').length;
	const missing = rows.filter(({ jsr }) => jsr === 'missing').length;
	const linkIssues = rows.filter(({ link }) => link.issue);
	const unknown = rows.some(({ npm, jsr, link }) => npm === 'unknown' || jsr === 'unknown' || link.error);
	const linked = rows.filter(({ link }) => !link.error && !link.issue).length;
	console.log(`npm downloadable: ${npmPublished}/${rows.length}. JSR published: ${jsrPublished}/${rows.length}.`);
	console.log(`JSR versions to backfill: ${missing}. JSR names linked: ${linked}/${rows.length}.`);
	const outstanding = rows.filter(({ npm, jsr, link }) =>
		npm !== 'published' || jsr !== 'published' || link.error || link.issue
	);
	if (outstanding.length) {
		console.table(outstanding.map(({ package: name, npm, jsr, link }) => ({
			Package: name,
			npm,
			JSR: jsr,
			'JSR repository link': link.error ?? link.issue ?? 'linked',
		})));
	}
	if (rows.some(({ jsr }) => jsr === 'yanked')) {
		console.log('Review yanked JSR versions separately. Their versions already exist.');
	}
	if (linkIssues.length) {
		console.log('Resolve the listed JSR package settings at https://jsr.io/@okikio before a full backfill.');
	}
	if (unknown) console.log('Retry the unverified lookups before deciding what to release.');
	if (missing && !unknown && !linkIssues.length && npmPublished === rows.length) {
		const channel = version.includes('-') ? 'beta' : 'latest';
		const command =
			`gh workflow run release.yml --repo okikio/utils --ref main -f release_tag='${tag}' -f channel=${channel} -f jsr_batch=all`;
		console.log(`Rehearse the tagged JSR source:\n  ${command} -f operation=jsr-check`);
		console.log(`If the rehearsal passes, backfill from the same tag:\n  ${command} -f operation=jsr-backfill`);
	}
	return unknown ? 2 : 0;
}

if (import.meta.main) {
	try {
		process.exitCode = await main(process.argv.slice(2));
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 2;
	}
}
