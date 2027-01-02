import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
/** Local policy checks include validation; the direct predicate is a lower-cost reference without that contract. */
import * as permission from './mod.ts';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
const Read = permission.define({ id: 'bench.read', target: schema.object({ id: schema.number() }) });
await using owner = context.create({ id: 'authz-bench', clock: new context.TestClock() });
const scope = permission.scope(owner, {
	permissions: [Read],
	checker: {
		maximumChecks: 10000,
		async check(_ctx, requests) {
			return requests.map((request) => ({ allowed: permission.matches(request, Read) && request.target.id % 2 === 0 }));
		},
	},
});

const counts = [1, 32, 256];
const fixtures = new Map(counts.map((count) => {
	const targets = Array.from({ length: count }, (_, id) => ({ id }));
	const checks = async function (): Promise<number> {
		let accepted = 0;
		for (const target of targets) {
			if (await permission.check(scope, Read, target)) accepted++;
		}
		return accepted;
	};
	return [count, { checks, targets }] as const;
}));

group('authorization', () => {
	bench('validated local permission checks, $count alternating accept/deny', function* (state) {
		const { checks } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await checks());
	}).args('count', counts);
	bench('predicate only: no validation, scope or evidence, $count alternating accept/deny', function* (state) {
		const { targets } = fixtures.get(state.get('count'))!;
		yield () => do_not_optimize(targets.filter((target) => target.id % 2 === 0).length);
	}).args('count', counts);
});

await run();
