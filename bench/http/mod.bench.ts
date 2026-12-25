// @benchmark register-only
import { bench, do_not_optimize, group } from 'mitata';

import * as server from '@okikio/server/http';

const app = server.create({
	routes: [server.route('GET', '/accounts/:id', (request) => Response.json({ path: new URL(request.url).pathname }))],
	middleware: [server.requestId({ generate: () => 'bench-request' }), server.securityHeaders()],
});

/**
 * Dispatch 100 fresh requests and release each response body before the next.
 * The default measures headers plus cancellation; consumption adds JSON decoding.
 */
async function batch(consume = false): Promise<number> {
	let status = 0;
	for (let index = 0; index < 100; index += 1) {
		const response = await app.fetch(new Request(`https://service.invalid/accounts/${index}`));
		status += response.status;
		if (consume) do_not_optimize(await response.json());
		else await response.body?.cancel();
	}
	return status;
}

group('HTTP composition', () => {
	bench('100 routed headers + body cancellation through middleware', async () => {
		do_not_optimize(await batch());
	}).gc('once');

	bench('100 routed requests + JSON consumption through middleware', async () => {
		do_not_optimize(await batch(true));
	}).gc('once');
});
