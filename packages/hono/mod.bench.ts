/** Compare equal Hono response work with an empty adapter; middleware composition is a root workflow. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { Hono } from 'hono';
import { fetch } from './mod.ts';
const app = new Hono();
app.get('/items/:id', (ctx) => ctx.text(ctx.req.param('id')));
const wrapped = fetch(app);

const paths = ['/items/42', '/missing'];
/** Include request creation and full body consumption in both candidates. */
async function request(path: string, adapted: boolean): Promise<readonly [number, string]> {
	const input = new Request('https://bench.invalid' + path);
	const response = await (adapted ? wrapped(input) : app.fetch(input));
	return [response.status, await response.text()];
}

group('Hono, response body consumed', () => {
	bench('adapter with no middleware, $path', function* (state) {
		const path = state.get('path');
		yield async () => do_not_optimize(await request(path, true));
	}).args('path', paths);
	bench('direct Hono with same request/body ownership, $path', function* (state) {
		const path = state.get('path');
		yield async () => do_not_optimize(await request(path, false));
	}).args('path', paths);
});

await run();
