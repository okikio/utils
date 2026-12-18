/** Verify the exact main push before publication, independently of the current qualification run. @module */
import process from 'node:process';
import { parseArgs } from 'node:util';

/** The repository, branch and workflow whose push runs count as evidence. */
export interface Scope {
	/** `owner/name`. Runs from forks never count. */
	readonly repository: string;
	/** Only pushes to this branch count. */
	readonly branch: string;
}

/** The run fields that admission reads. GitHub sends more; the rest is ignored. */
interface Run {
	readonly id: number;
	readonly sha: string;
	readonly created: number;
	readonly passed: boolean;
}

const Sha = /^[0-9a-f]{40}$/u;

/** Inspect provider JSON without trusting its shape. */
const record = (value: unknown): Record<string, unknown> | undefined =>
	value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/**
 * Keep push runs on the scope's branch whose source and head are both this repository. The API
 * filters by these fields too, but a filter is a request, not proof, so each run is checked again.
 */
function pushes(runs: readonly unknown[], { repository, branch }: Scope): Run[] {
	const same = (value: unknown) => typeof value === 'string' && value.toLowerCase() === repository.toLowerCase();
	return runs.flatMap((value) => {
		const run = record(value);
		if (
			!run || run.event !== 'push' || run.head_branch !== branch ||
			!same(record(run.repository)?.full_name) || !same(record(run.head_repository)?.full_name)
		) return [];
		const created = typeof run.created_at === 'string' ? Date.parse(run.created_at) : Number.NaN;
		if (
			typeof run.id !== 'number' || !Number.isSafeInteger(run.id) || run.id < 1 ||
			typeof run.head_sha !== 'string' || !Sha.test(run.head_sha) || !Number.isFinite(created)
		) throw new TypeError('GitHub returned a push run without a valid id, commit or creation time.');
		return [{
			id: run.id,
			sha: run.head_sha,
			created,
			passed: run.status === 'completed' && run.conclusion === 'success',
		}];
	});
}

/**
 * Return the id of the latest main-push run for `revision` when that run passed. An older passing
 * run does not count when a newer run on the same commit failed or is still running.
 */
export function admit(runs: readonly unknown[], scope: Scope & { readonly revision: string }): number {
	const [latest] = pushes(runs, scope).filter((run) => run.sha === scope.revision).sort((a, b) => b.id - a.id);
	if (!latest) throw new Error(`No CI run for a push to ${scope.branch} exists for ${scope.revision}.`);
	if (!latest.passed) throw new Error(`The latest CI run for ${scope.revision} (${latest.id}) has not passed.`);
	return latest.id;
}

/** Read one page of up to 100 runs for a workflow. Every filter is checked again by the caller. */
export async function runs(
	scope: Scope & { readonly workflow: string; readonly token: string },
	query: Readonly<Record<string, string>>,
	request: typeof fetch = fetch,
): Promise<unknown[]> {
	const url = new URL(`https://api.github.com/repos/${scope.repository}/actions/workflows/${scope.workflow}/runs`);
	url.search = new URLSearchParams({ ...query, branch: scope.branch, event: 'push', per_page: '100' }).toString();
	const response = await request(url, {
		headers: {
			Accept: 'application/vnd.github+json',
			Authorization: `Bearer ${scope.token}`,
			'X-GitHub-Api-Version': '2026-03-10',
		},
		redirect: 'error',
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok) throw new Error(`GitHub returned ${response.status} for the ${scope.workflow} runs.`);
	const page = record(await response.json());
	if (!Array.isArray(page?.workflow_runs)) throw new TypeError('GitHub returned a runs page without workflow_runs.');
	return page.workflow_runs;
}

if (import.meta.main) {
	const { positionals: [command], values } = parseArgs({
		allowPositionals: true,
		options: { sha: { type: 'string' } },
	});
	const repository = process.env.GITHUB_REPOSITORY ?? '';
	const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? '';
	const scope = { repository, branch: 'main', workflow: 'ci.yml', token };
	if (!/^[\w.-]+\/[\w.-]+$/u.test(repository) || !token) {
		throw new Error('Set GITHUB_REPOSITORY and GH_TOKEN to read CI evidence.');
	}
	if (command === 'release') {
		const revision = values.sha ?? '';
		if (!Sha.test(revision)) throw new TypeError('Pass --sha with a full lowercase commit SHA.');
		const id = admit(await runs(scope, { head_sha: revision }), { ...scope, revision });
		console.log(`CI run ${id} passed on a push to main for ${revision}.`);
	} else {
		throw new TypeError('Usage: evidence.ts release --sha <sha>');
	}
}
