/** Denied-expression cost scales with evidence size; a boolean check returns less information. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as permission from './mod.ts';
import * as context from '@okikio/context';
await using owner = context.create({ id: 'permission-explain', clock: new context.TestClock() });

const counts = [10, 100, 1000];
const fixtures = new Map(counts.map((count) => {
	const Check = permission.define({ id: `bench.explain.${count}` });
	const scope = permission.scope(owner, {
		permissions: [Check],
		checker: {
			maximumChecks: count,
			async check(_ctx, requests) {
				return requests.map(() => ({ allowed: false, reason: 'policy' }));
			},
		},
	});
	const expression = permission.all(...Array.from({ length: count }, () => Check));
	const limits = { maximumNodes: count + 1, maximumDepth: 2, details: false, maximumDetailCodeUnits: 0 };
	return [count, { scope, expression, limits }] as const;
}));

group('permission explanation', () => {
	bench('ordinary check, boolean result, $count denied leaves', function* (state) {
		const { scope, expression } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await permission.check(scope, expression));
	}).args('count', counts);
	bench('bounded redacted explanation, $count denied leaves', function* (state) {
		const { scope, expression, limits } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await permission.explain(scope, expression, limits));
	}).args('count', counts);
});

await run();
