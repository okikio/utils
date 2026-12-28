/** Inspection must not acquire configured resources; compare bounded live reports with static graph documents. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { AsyncDisposableStack } from '@okikio/dispose';
import * as resource from './mod.ts';
import * as context from '@okikio/context';
await using owner = context.create({ id: 'resource-inspect', clock: new context.TestClock() });
await using reportOwners = new AsyncDisposableStack();

const counts = [10, 100, 1000];
const fixtures = new Map(counts.map((count) => {
	const implementations = resource.implementations(...Array.from({ length: count }, (_, index) => {
		const Definition = resource.define<number>()({
			id: `bench.resource.${index}`,
			description: 'Unacquired diagnostic fixture.',
		});
		return resource.implement(Definition, {
			create() {
				throw new Error('Inspection must not acquire.');
			},
		});
	}));
	const collection = reportOwners.use(resource.create(implementations, { ctx: owner, host: {} }));
	return [count, { collection, implementations }] as const;
}));

group('resource inspection', () => {
	bench('bounded 20-entry lifetime report, $count definitions', function* (state) {
		const { collection } = fixtures.get(state.get('count'))!;
		yield () => do_not_optimize(resource.inspect(collection, { maximumResources: 20 }));
	}).args('count', counts);
	bench('static full graph document, different information, $count definitions', function* (state) {
		const { implementations } = fixtures.get(state.get('count'))!;
		yield () =>
			do_not_optimize(
				resource.document(implementations.implementations.map((entry) => entry.definition), implementations),
			);
	}).args('count', counts);
});

await run();
