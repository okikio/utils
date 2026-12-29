/** A slow first page must not stop later pages from using free slots. */
import { it } from 'node:test';
import { expect } from '@std/expect';
import { map, parallel, sleep } from '../instructions.ts';
import type { WorkflowCompletionAny, WorkflowInstruction } from '../types.ts';
import { replay } from './rebuild.ts';
import type { Cursor } from './live.ts';

it('admits a new page per completion without revisiting finished branches and returns discovery order', async () => {
	const pages = Array.from({ length: 256 }, (_, i) => i);
	const done = new Set<number>();
	const touched = new Set<number>();
	function* batch(): Generator<WorkflowInstruction, unknown, WorkflowCompletionAny> {
		return yield* map(pages, (id) => sleep('PT1S', { key: String(id) }), { key: String, concurrency: 16 });
	}
	const cursor: Cursor = { iterator: batch(), roots: new Map(), keys: new Set() };
	const steps = {
		async step(command: WorkflowInstruction, path: string) {
			if (command.type === 'map') {
				cursor.roots.set(path, path);
				return;
			}
			const id = Number(command.key);
			touched.add(id);
			if (done.has(id)) return { type: 'success' as const, value: id };
		},
		async choose(_path: string, key: string) {
			return key;
		},
		async verify() {},
	};
	const initial = await replay(cursor.iterator, steps, cursor);
	expect(initial.done).toBe(false);
	expect([...touched]).toEqual(pages.slice(0, 16));
	// Complete page zero last. Every wake admits a replacement while one remains.
	for (const id of [...pages.slice(1), 0]) {
		touched.clear();
		done.add(id);
		const turn = await replay(cursor.iterator, steps, cursor);
		expect(touched.has(id)).toBe(true);
		expect([...touched].filter((page) => done.has(page))).toEqual([id]);
		if (id === 0) expect(turn).toEqual({ done: true, value: pages });
		else if (!turn.done) expect(turn.pending).toHaveLength(Math.min(16, pages.length - done.size));
		else throw new Error('Returned before the oldest request completed.');
	}
});

it('rebuilds a suspended parallel group containing a single-use generator', async () => {
	function* child() {
		return yield* sleep('PT1S');
	}
	function* parent() {
		return yield* parallel({ child: child() });
	}
	const cursor: Cursor = { iterator: parent(), roots: new Map(), keys: new Set() };
	const turn = await replay(cursor.iterator, {
		async step() {
			return undefined;
		},
		async verify() {},
		async choose(_path, key) {
			return key;
		},
	}, cursor);
	expect(turn.done).toBe(false);
	expect(cursor.rebuild).toBe(true);
});
