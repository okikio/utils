/** Select CI tasks from the same Mise inputs used by contributors. @module */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import process from 'node:process';

interface Pull {
	readonly number: number;
	readonly draft: boolean;
	readonly head: { readonly ref: string; readonly repo: { readonly full_name: string } | null };
	readonly base: { readonly ref: string; readonly sha: string };
}
interface Selection {
	readonly selected: boolean;
	/** Absent when the full suite must run. */
	readonly base?: string;
}

/**
 * Follow open base branches, including stacks created without the native stack API.
 * Only a ready descendant from this repository can take over a parent's checks. Never
 * suppress a check on the strength of a same-named branch from someone else's fork.
 */
export function selectPull(number: number, repository: string, pulls: readonly Pull[]): Selection {
	const local = pulls.filter((pr) => pr.head.repo?.full_name === repository);
	const current = local.find((pr) => pr.number === number);
	if (!current) return { selected: true };
	if (current.draft) return { selected: false };
	let bottom = current;
	const seen = new Set<number>();
	while (true) {
		if (seen.has(bottom.number)) return { selected: true };
		seen.add(bottom.number);
		const parents = local.filter((pr) => pr.head.ref === bottom.base.ref);
		if (parents.length > 1) return { selected: true };
		if (!parents[0]) break;
		bottom = parents[0];
	}
	// Visit draft branches too. A ready PR above one of them still covers this change.
	const branches = new Set([current.head.ref]);
	for (const branch of branches) {
		for (const child of local) {
			if (child.base.ref !== branch) continue;
			if (!child.draft) return { selected: false };
			branches.add(child.head.ref);
		}
	}
	if (!/^[a-f0-9]{40}$/u.test(bottom.base.sha)) return { selected: true };
	return { selected: true, base: bottom.base.sha };
}

/** Keep history checks and public contracts even for a change outside all test inputs. */
export function jobs(tasks: readonly string[]): { task: string; shard?: string }[] {
	const checks: { task: string; shard?: string }[] = [{ task: 'lint' }, { task: 'check:source' }];
	for (const task of tasks) {
		if (!task.startsWith('verify:')) continue;
		if (task === 'verify:node' || task === 'verify:deno') checks.push({ task, shard: '1/2' }, { task, shard: '2/2' });
		else checks.push({ task });
	}
	return checks;
}

/** Bound the REST response to the branch relationships and SHAs, even in a large repository. */
function pullRequest(): Selection {
	const repo = process.env.GITHUB_REPOSITORY;
	if (!repo || !process.env.PR_NUMBER) return { selected: true };
	try {
		const pages = execFileSync('gh', [
			'api',
			'--paginate',
			`repos/${repo}/pulls?state=open&per_page=100`,
			'--jq',
			'.[] | {number, draft, head: {ref:.head.ref, repo:{full_name:.head.repo.full_name}},base:{ref:.base.ref,sha:.base.sha}}',
		], { encoding: 'utf8', timeout: 30000 });
		const pulls = pages.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
		return selectPull(Number(process.env.PR_NUMBER), repo, pulls);
	} catch {
		console.warn('Cannot establish the PR stack. Running the full suite.');
		return { selected: true };
	}
}

/** Ask Mise which targets read these changes. A missing base must never produce a green empty matrix. */
function tasks(base?: string): string[] {
	const read = (...args: string[]) =>
		JSON.parse(execFileSync('mise', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
	if (base) {
		try {
			const result = read(
				'run',
				'--no-deps',
				'--affected',
				'--affected-committed',
				'--affected-base',
				base,
				'--affected-head',
				'HEAD',
				'--affected-json',
				'verify:*',
				':::',
				'test:interop',
				':::',
				'bench:claims',
			);
			return result.tasks.map((task: { name: string }) => task.name);
		} catch {
			console.warn('Cannot compare this checkout with the stack base. Running the full suite.');
		}
	}
	return [
		...read('tasks', 'ls', '--no-global', '--json').map((task: { name: string }) => task.name),
		'test:interop',
		'bench:claims',
	];
}

if (import.meta.main) {
	const { selected, base } = pullRequest();
	const names = selected ? tasks(base) : [];
	const plan = {
		selected,
		base: base ?? '',
		checks: selected ? jobs(names) : [],
		interop: names.includes('test:interop'),
		claims: Boolean(process.env.PR_NUMBER) && names.includes('bench:claims'),
	};
	console.log(JSON.stringify(plan, null, 2));
	if (process.env.GITHUB_OUTPUT) {
		for (const [name, value] of Object.entries(plan)) {
			const output = typeof value === 'string' ? value : JSON.stringify(value);
			appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${output}\n`);
		}
	}
}
