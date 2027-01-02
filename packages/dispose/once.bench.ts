/** Cost of constructing one cleanup owner and joining concurrent close callers. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { once } from './once.ts';

const sizes = [1, 100, 10_000];
group('joined cleanup including construction', () => {
	bench('once ($callers callers)', function* (state) {
		const callers = state.get('callers');
		yield async () => {
			const value = once(() => {});
			await Promise.all(Array.from({ length: callers }, () => value.close()));
			do_not_optimize(value);
		};
	}).args('callers', sizes);
	bench('explicit published promise ($callers callers)', function* (state) {
		const callers = state.get('callers');
		yield async () => {
			let completion: Promise<void> | undefined;
			const close = () => completion ??= Promise.resolve().then(() => {});
			await Promise.all(Array.from({ length: callers }, close));
			do_not_optimize(completion);
		};
	}).args('callers', sizes);
});
await run();
