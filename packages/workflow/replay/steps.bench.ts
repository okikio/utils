/** CPU cost of indexing and replaying one saved timer prefix, excluding SQL, timer delay and codecs. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { sleep } from '../instructions.ts';
import { replay } from './rebuild.ts';
import type { Cursor } from './live.ts';
import type { WorkflowCompletionAny, WorkflowInstruction } from '../types.ts';
import { Steps } from './steps.ts';
import type { SavedStep } from '../persistence.ts';

function timer(_: unknown, index: number): SavedStep {
	return {
		path: `${index}:page-${index}`,
		parent: null,
		type: 'sleep',
		fingerprint: String(index),
		outcome: { type: 'success', value: { kind: 'value', value: '2026-01-01T00:00:00Z' } },
	};
}

group('saved workflow instructions', () => {
	bench('index and read $size saved timers', function* (trial) {
		const history = Array.from({ length: trial.get('size') }, timer);
		const requests = history.map(({ path, fingerprint }) => ({ path, fingerprint, type: 'sleep' as const }));
		yield () => {
			const steps = new Steps(history);
			for (const request of requests) do_not_optimize(steps.visit(request));
		};
	}).args('size', [8, 32, 256]);
});

/** The same named yields in both modes. One new answer arrives between turns. */
function* chain(size: number): Generator<WorkflowInstruction, number, WorkflowCompletionAny> {
	for (let i = 0; i < size; i++) yield* sleep('PT1S', { key: String(i) });
	return size;
}

/** Isolate generator construction, instruction creation and interpretation.
 * Storage, claim checks, codecs and snapshot validation are excluded in both modes.
 */
async function turns(size: number, retain: boolean) {
	const iterator = chain(size);
	const cursor: Cursor | undefined = retain ? { iterator, keys: new Set(), roots: new Map() } : undefined;
	let ready = 0;
	const steps = {
		async step(_command: WorkflowInstruction, path: string) {
			cursor?.roots.set(path, path);
			if (Number(path.slice(0, path.indexOf(':'))) === ready) return;
			return { type: 'success' as const, value: undefined };
		},
		async choose(_path: string, key: string) {
			return key;
		},
		async verify() {},
	};
	for (; ready <= size; ready++) {
		const current = ready === 0 || retain;
		do_not_optimize(await replay(current ? iterator : chain(size), steps, cursor));
	}
}

group('root interpreter across all wakes', () => {
	bench('rebuild $size steps', function* (trial) {
		const size = trial.get('size');
		yield async () => await turns(size, false);
	}).args('size', [8, 32, 128]);
	bench('resume $size steps', function* (trial) {
		const size = trial.get('size');
		yield async () => await turns(size, true);
	}).args('size', [8, 32, 128]);
});
await run();
