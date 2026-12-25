/** Compare a real Hono response with and without the portable middleware seam. */
import { bench, do_not_optimize, group } from 'mitata';
import { Hono } from 'hono';
import * as adapter from '@okikio/hono';
import * as http from '@okikio/server/http';
import { run } from '#tools/bench/run.ts';
const app = new Hono();
app.get('/health', (ctx) => ctx.json({ status: 'ok' }));
const wrapped = adapter.fetch(app, [http.securityHeaders()]);
/** Consuming the body is part of the operation, so no stream escapes a trial. */
async function request(handler: http.Handler): Promise<unknown> {
	const response = await handler(new Request('https://bench.invalid/health'));
	return await response.json();
}
const initial = await wrapped(new Request('https://bench.invalid/health'));
await initial.body?.cancel();
group('Hono middleware composition', () => {
	bench('Hono + utility security headers + JSON consumption', async () => do_not_optimize(await request(wrapped)));
	bench(
		'Hono direct + JSON consumption (no security middleware)',
		async () => do_not_optimize(await request((request) => app.fetch(request))),
	);
});
await run();
