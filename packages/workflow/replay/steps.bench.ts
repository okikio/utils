/** CPU cost of indexing and replaying one saved timer prefix, excluding SQL, timer delay and codecs. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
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
await run();
