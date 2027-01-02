/** Direct validated attempts isolate Activity ownership from process/Worker provider startup. */
import { bench, do_not_optimize, group } from 'mitata';
import * as context from '@okikio/context';
import * as resource from '@okikio/capability/resource';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import * as activity from './mod.ts';
import * as engine from './engine.ts';
import { run } from '@okikio/tools/bench/package';
const NumberSchema = schema.number();
const Local = engine.define({ id: 'bench.local' });
const Add = activity.define({
	id: 'bench.add',
	version: '1',
	input: codec.identity(NumberSchema),
	result: codec.identity(NumberSchema),
	placement: engine.require(Local),
});
const live = activity.implement(Add, {
	async run(ctx) {
		return ctx.input + 1;
	},
});
await using parent = context.create({ id: 'activity-bench', clock: new context.TestClock() });
await using resources = resource.create(resource.implementations(), { host: {}, ctx: parent });
const counts = [1, 100];
async function cycle(count: number, mode: 'attempt' | 'call' | 'direct'): Promise<number> {
	let sum = 0;
	for (let index = 0; index < count; index++) {
		let result: number;
		if (mode === 'call') {
			result = await activity.invoke(live, index, { ctx: parent, engine: Local, resources });
		} else if (mode === 'attempt') {
			result = await activity.run({
				implementation: live,
				engine: Local,
				input: index,
				ctx: parent,
				resources,
				jobId: 'bench:' + index,
				attempt: 1,
			});
		} else {
			result = await schema.parse(NumberSchema, (await schema.parse(NumberSchema, index)) + 1);
		}
		sum += result;
	}
	return sum;
}

group('Activity', () => {
	bench('owned Activity input, operation and result, $count local validated attempts', function* (state) {
		const count = state.get('count');
		yield async () => do_not_optimize(await cycle(count, 'attempt'));
	}).args('count', counts);
	bench('local call with generated identity and owned lifetime, $count local validated attempts', function* (state) {
		const count = state.get('count');
		yield async () => do_not_optimize(await cycle(count, 'call'));
	}).args('count', counts);
	bench(
		'direct operation with same number validation, no attempt ownership, $count local validated attempts',
		function* (state) {
			const count = state.get('count');
			yield async () => do_not_optimize(await cycle(count, 'direct'));
		},
	).args('count', counts);
});

await run();
