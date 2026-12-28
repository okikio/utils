import { it } from 'node:test';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import { direct, recover, supervised } from './fixtures/lifecycle.ts';

for (const count of [1, 16, 64]) {
	it(`starts ${count} local workers and replaces only the children selected by the strategy`, async () => {
		await using ctx = context.create({ id: 'tree-replacement' });
		expect(await direct(ctx, count)).toBe(count);
		expect(await supervised(ctx, count)).toBe(count);
		expect(await recover(ctx, count, 'one_for_one')).toEqual({ started: count + 1, reply: 42 });
		expect(await recover(ctx, count, 'one_for_all')).toEqual({ started: count * 2, reply: 42 });
	});
}
