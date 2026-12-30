/** Isolate the CPU work of a page result from SQL transport and the network read. @module */
import { bench, do_not_optimize } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { decode, encode, OutcomeSchema } from '../execution.ts';
import { snapshot } from '../durable.ts';
import { Steps } from './steps.ts';
import type { SavedStep } from '../persistence.ts';

const page = { id: 0, title: 'Page 0', links: [1, 2] };
const raw = snapshot(page, 'page');
const result = { type: 'success', value: { kind: 'value', value: page } };

bench('encode a captured page and enforce its UTF-8 limit', () => {
	do_not_optimize(encode(raw, 4096));
});

bench('validate and restore a page returned by the store', () => {
	const outcome = OutcomeSchema.parse(result);
	if (outcome.type === 'success') do_not_optimize(decode(outcome.value));
});

// The driver has already decoded JSONB. Every pass starts with plain records.
// Visit the same positions a replacement worker must match before continuing.
bench('restore and consume $size saved pages', function* (trial) {
	const requests = Array.from({ length: trial.get('size') }, (_, index) => ({
		type: 'step' as const,
		path: index + ':page-' + index,
		fingerprint: String(index),
	}));
	yield () => {
		const rows: SavedStep[] = requests.map((request) => ({
			...request,
			parent: null,
			outcome: OutcomeSchema.parse(result),
		}));
		const history = new Steps(rows);
		for (const request of requests) {
			const outcome = history.visit(request)?.outcome;
			if (outcome?.type === 'success') do_not_optimize(decode(outcome.value));
		}
	};
}).args('size', [25, 256]);
await run();
