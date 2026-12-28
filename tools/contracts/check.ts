/**
 * Check the committed contracts. CI runs it as `mise run check:contracts` in the source lane.
 *
 * 1. Fail when `contracts/` is not what `mise run contracts` would write now.
 * 2. Compare `contracts/` with a base revision and fail on a breaking change that keeps the same major version. The
 *    base is `--base <revision>`. In a GitHub pull request, CI supplies the base commit of the whole stack.
 *    Without a selected commit, fall back to the PR base branch or print a notice outside CI.
 *
 * Additive and deprecating changes are notices. In GitHub Actions, failures and notices are also added to the job
 * summary (`GITHUB_STEP_SUMMARY`), so a reviewer sees them on the run page.
 *
 * @module
 */
import { env, exit } from 'node:process';
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { check } from './mod.ts';
import { files, gate } from './gate.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const folder = `${root}contracts`;
const { values } = parseArgs({ options: { base: { type: 'string' } } });
const summary = env.GITHUB_STEP_SUMMARY;

const problems = await check(folder);
if (problems.length > 0) {
	console.error(`contracts/ is not current. Run \`mise run contracts\` and commit the result.\n${problems.join('\n')}`);
	exit(1);
}
console.log('contracts/ is current.');

/** Return the base revision to compare with, or undefined when there is none. */
function base(): string | undefined {
	if (values.base !== undefined) return values.base;
	// CI already checked out the full history. Compare every layer with the same stack base.
	if (env.MISE_AFFECTED_BASE) return env.MISE_AFFECTED_BASE;
	const branch = env.GITHUB_BASE_REF;
	if (branch === undefined || branch === '') return undefined;
	// A pull request checkout has depth 1, so fetch the tip of the base branch first.
	execFileSync('git', ['fetch', '--no-tags', '--depth=1', 'origin', `refs/heads/${branch}`], {
		cwd: root,
		stdio: 'inherit',
	});
	return 'FETCH_HEAD';
}

const revision = base();
if (revision === undefined) {
	console.log('No base revision: pass --base <revision> to compare contracts/ with it.');
	exit(0);
}
const result = gate(files.git(revision, root), files.folder(folder));
for (const notice of result.notices) console.log(`notice: ${notice}`);
for (const failure of result.failures) console.error(`error: ${failure}`);
if (summary !== undefined && summary !== '' && result.failures.length + result.notices.length > 0) {
	const lines = [
		'### Contract changes',
		'',
		...result.failures.map((failure) => `- **Blocked:** ${failure}`),
		...result.notices.map((notice) => `- ${notice}`),
		'',
	];
	appendFileSync(summary, `${lines.join('\n')}\n`);
}
if (result.failures.length > 0) {
	console.error(
		'A breaking change needs a new major version: raise the version in define() and run `mise run contracts`.',
	);
	exit(1);
}
console.log(`contracts/ is compatible with ${revision}.`);
