/** Static grant indexing and bounded explanation cost retain application policy calls. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as context from '@okikio/context';
import { entitlement, permission, role } from './mod.ts';

await using owner = context.create({ id: 'adapters', clock: new context.TestClock() });

const counts = [10, 1000];
const fixtures = new Map(counts.map((count) => {
	const grants = Array.from({ length: count }, (_, index) => permission.define({ id: `read.${index}` }));
	const Member = role.define({ id: 'member', permissions: grants });
	const checker = role.checker([Member], {
		maximumRoles: 1,
		maximumGrants: count,
		maximumChecks: 1,
		policy: (_ctx, request) => ({ allowed: request.target === undefined }),
	});
	const request = { definition: grants[count - 1]!, target: undefined };
	const definitions = Array.from({ length: count }, (_, index) => entitlement.define({ id: `feature.${index}` }));
	const requirements = definitions.map(entitlement.require);
	const provider = {
		maximumChecks: count,
		async check() {
			return definitions.map(() => ({ allowed: false as const, reason: 'plan excludes feature' }));
		},
	};
	const options = { maximumChecks: count, maximumReasonLength: 16, details: true };

	return [count, { Member, checker, request, provider, requirements, options }] as const;
}));

group('static role', () => {
	bench('reused grant index and target policy, $count exact grants', function* (state) {
		const { checker, request } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await checker.check(owner, [request]));
	}).args('count', counts);
	bench('authored linear lookup and target policy; no contract checks, $count exact grants', function* (state) {
		const { Member, request } = fixtures.get(state.get('count'))!;
		yield () => do_not_optimize(Member.permissions.includes(request.definition) && request.target === undefined);
	}).args('count', counts);
});

group('entitlement', () => {
	bench('bounded immutable explanation, $count ordered denials', function* (state) {
		const { provider, requirements, options } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await entitlement.explain(owner, provider, requirements, options));
	}).args('count', counts);
	bench('provider answers alone; no validation or report, $count ordered denials', function* (state) {
		const { provider } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await provider.check());
	}).args('count', counts);
});

await run();
