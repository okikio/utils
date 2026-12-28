import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { jobs, selectPull } from './plan.ts';
import { shard } from './discover.ts';

const repo = 'org/app';
const base = '1'.repeat(40);
const layer = (number: number, parent: string, name: string) => ({
	number,
	draft: false,
	base: { ref: parent, sha: number === 1 ? base : '2'.repeat(40) },
	head: { ref: name, repo: { full_name: repo } },
});
const root = layer(1, 'main', 'first');
const child = layer(2, 'first', 'second');
const tip = layer(3, 'second', 'third');

describe('pull request checks', () => {
	it('checks the tip against the first base, regardless of API order', () => {
		const pulls = [tip, root, child];
		expect(selectPull(1, repo, pulls)).toEqual({ selected: false });
		expect(selectPull(2, repo, pulls)).toEqual({ selected: false });
		expect(selectPull(3, repo, pulls)).toEqual({ selected: true, base });
	});
	it('keeps independent tips, a ready parent below a draft and unrelated forks', () => {
		const other = layer(4, 'first', 'other');
		expect(selectPull(4, repo, [root, child, other])).toEqual({ selected: true, base });
		expect(selectPull(1, repo, [root, { ...child, draft: true }])).toEqual({ selected: true, base });
		const fork = { ...child, head: { ...child.head, repo: { full_name: 'fork/app' } } };
		expect(selectPull(1, repo, [root, fork])).toEqual({ selected: true, base });
		expect(selectPull(2, repo, [root, fork])).toEqual({ selected: true });
	});
	it('checks the last ready PR even when an intermediate branch is a draft', () => {
		const pulls = [tip, { ...child, draft: true }, root];
		expect(selectPull(1, repo, pulls)).toEqual({ selected: false });
		expect(selectPull(2, repo, pulls)).toEqual({ selected: false });
		expect(selectPull(3, repo, pulls)).toEqual({ selected: true, base });
	});
	it('requires full checks for missing, ambiguous, or cyclic ancestry', () => {
		expect(selectPull(3, repo, [root])).toEqual({ selected: true });
		expect(selectPull(3, repo, [tip, child, root, layer(4, 'main', 'first')])).toEqual({ selected: true });
		expect(selectPull(1, repo, [layer(1, 'second', 'first'), child])).toEqual({ selected: true });
	});
	it('divides only the two native test hosts and retains lint and source checks', () => {
		expect(jobs(['verify:deno', 'verify:node', 'verify:bun', 'test:interop'])).toEqual([
			{ task: 'lint' },
			{ task: 'check:source' },
			{ task: 'verify:deno', shard: '1/2' },
			{ task: 'verify:deno', shard: '2/2' },
			{ task: 'verify:node', shard: '1/2' },
			{ task: 'verify:node', shard: '2/2' },
			{ task: 'verify:bun' },
		]);
		expect(jobs([])).toEqual([{ task: 'lint' }, { task: 'check:source' }]);
	});
});

describe('native test sharding', () => {
	it('selects native flags and includes the isolated proxy once', () => {
		expect(shard('deno', '1/2', 2)).toEqual({ flag: '--shard=1/2', first: true });
		expect(shard('deno', '2/2', 2).first).toBe(false);
		expect(shard('node', '2/3', 3).flag).toBe('--test-shard=2/3');
		expect(shard('node', undefined, 2)).toEqual({ first: true });
	});
	it('rejects empty shards and unsupported hosts before invoking a test', () => {
		for (const value of ['0/1', '2/1', '1/0', '1/3', '2/no', '1.5/2', '']) {
			expect(() => shard('node', value, 2)).toThrow();
		}
		for (const host of ['bun', 'docs', 'postgres', 'comparisons']) expect(() => shard(host, '1/2', 2)).toThrow();
	});
});
