/** Read-only evidence and explicit application remain distinct measured contracts. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as context from '@okikio/context';
import * as requirement from '@okikio/capability/requirement';
import * as resilience from '@okikio/capability/resilience';
await using owner = context.create({ id: 'policy-benchmark' });
const ctx = requirement.scope(owner, { interpreters: { feature: { async apply() {} } } });

const counts = [1, 100, 1000];
const fixtures = new Map(counts.map((count) => {
	const entries = Array.from(
		{ length: count },
		(_, index) =>
			requirement.define({ family: 'feature', action: 'require', definition: { kind: 'feature', id: String(index) } }),
	);
	return [count, { entries }] as const;
}));

group('requirement evidence, one configured family', () => {
	bench('inspect without evaluator, $count declarations', function* (state) {
		const count = state.get('count');
		const { entries } = fixtures.get(count)!;
		yield async () =>
			do_not_optimize(await requirement.explain(ctx, entries, { maximumRequirements: count, mode: 'inspect' }));
	}).args('count', counts);
	bench('explicit apply-mode explanation, $count declarations', function* (state) {
		const count = state.get('count');
		const { entries } = fixtures.get(count)!;
		yield async () =>
			do_not_optimize(await requirement.explain(ctx, entries, { maximumRequirements: count, mode: 'apply' }));
	}).args('count', counts);
	bench('ordinary apply reference without report, $count declarations', function* (state) {
		const { entries } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await requirement.check(ctx, entries));
	}).args('count', counts);
});

const policies = [resilience.timeout({ seconds: 1 }), resilience.retry({ jitter: false })];
const claims = [{ type: 'timeout', owner: 'server', id: 'request' }, {
	type: 'retry',
	owner: 'adapter',
	id: 'provider',
}] as const;
group('declared resilience versus deployment ownership', () => {
	bench(
		'validation and owner-claim comparison',
		() =>
			do_not_optimize(resilience.inspect(policies, claims, { maximumPolicies: 2, maximumOwners: 2, safety: 'safe' })),
	);
	bench(
		'existing validation reference without owner claims',
		() => do_not_optimize(resilience.validate(policies, { safety: 'safe' })),
	);
});
await run();
