/** Resource lifetimes and effect acceptance have distinct ownership costs; external provider I/O is excluded. */
import { bench, do_not_optimize, group } from 'mitata';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as resource from './mod.ts';
import * as effect from '../effect/mod.ts';
import { run } from '@okikio/tools/bench/package';
const Value = resource.define<{ value: number }>()({ id: 'bench.value', description: 'A short-lived numeric value.' });

const counts = [1, 32, 256];
async function cycle(count: number, owned: boolean): Promise<number> {
	let sum = 0;
	for (let index = 0; index < count; index++) {
		await using ctx = context.create({ id: 'resource', clock: new context.TestClock() });
		if (owned) {
			await using values = resource.create(
				resource.implementations(resource.implement(Value, {
					create: ({ ctx }) => {
						ctx.defer(() => {});
						return { value: index };
					},
				})),
				{ host: {}, ctx },
			);
			sum += (await values.get(ctx, Value)).value;
		} else {
			sum += ({ value: index }).value;
		}
	}
	return sum;
}

group('resource', () => {
	bench('owned validated definition lookup and cleanup, $count acquire/use/dispose lifetimes', function* (state) {
		const count = state.get('count');
		yield async () => do_not_optimize(await cycle(count, true));
	}).args('count', counts);
	bench('direct value, no collection or cleanup contract, $count acquire/use/dispose lifetimes', function* (state) {
		const count = state.get('count');
		yield async () => do_not_optimize(await cycle(count, false));
	}).args('count', counts);
});

const Saved = effect.define({ id: 'bench.saved', value: schema.number() });
await using owner = context.create({ id: 'effects', clock: new context.TestClock() });
let accepted = 0;
const effects = effect.scope(owner, {
	effects: [Saved],
	emitter: {
		async emit() {
			accepted++;
		},
	},
});
group('effect acceptance, warm local emitter', () => {
	bench(
		'validated effect with definition and occurrence envelope',
		async () => do_not_optimize(await effect.emit(effects, Saved, 1, { key: 'one' })),
	);
	bench('direct accepting sink only, no validation or envelope', async () => {
		accepted++;
		do_not_optimize(accepted);
	});
});
await run();
