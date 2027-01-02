/** Real loopback client boundaries and read-only routing evidence use the existing compiler and router. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '#tools/bench/run.ts';
import * as client from '@okikio/server/client';
import * as endpoint from '@okikio/server/endpoint';
import * as service from '@okikio/server/service';
import * as router from '@okikio/server/http/router';
import * as response from '@okikio/http/response';
import { readBytes } from '@okikio/http/response/body';
import * as schema from '@okikio/schema';
await using owners = new AsyncDisposableStack();
/** Each client and manual request use the same compiled service, payload and response limits. */
function loopback(size: number) {
	const ValueSchema = schema.object({ text: schema.string() });
	const Output = response.ok(ValueSchema, { description: 'Echo payload.' });
	const Route = endpoint.post({ id: `echo-${size}`, path: '/echo', json: ValueSchema, responses: [Output] });
	const Api = service.define({ id: `echo-${size}`, path: '/', endpoints: [Route] });
	const compiled = service.compile(
		service.implement(Api, {
			endpoints: [endpoint.handler(Route, ({ input }) => response.create(Output, input.json))],
		}),
	);
	const runtime = owners.use(service.create(compiled, { host: {} }));
	const options = {
		baseUrl: 'https://local.invalid',
		fetch: runtime.fetch,
		maximumDeclarations: 10,
		maximumRequestBytes: size + 1024,
		maximumResponseBytes: size + 1024,
	};
	const caller = client.create(Route, options), payload = { text: 'x'.repeat(size) };
	const manual = async function (): Promise<unknown> {
		await schema.parse(ValueSchema, payload);
		const native = await runtime.fetch(
			new Request('https://local.invalid/echo', {
				method: 'POST',
				body: JSON.stringify(payload),
				headers: { 'content-type': 'application/json' },
				redirect: 'manual',
				credentials: 'omit',
			}),
		);
		return await schema.parse(ValueSchema, JSON.parse(new TextDecoder().decode(await readBytes(native, size + 1024))));
	};
	return { Route, options, payload, caller, manual, compiled };
}

const services = new Map([[1024, loopback(1024)], [1048576, loopback(1048576)]]);
const sizes = [...services.keys()];
group('client real service loopback', () => {
	bench('client construction without IO, $size text code units', function* (state) {
		const { Route, options } = services.get(state.get('size'))!;
		yield () => do_not_optimize(client.create(Route, options));
	}).args('size', sizes);
	bench('typed client bounded call, $size text code units', function* (state) {
		const { caller, Route, payload } = services.get(state.get('size'))!;
		yield async () => do_not_optimize(await caller.invoke(Route.operations[0], { json: payload }));
	}).args('size', sizes);
	bench('manual fetch same validators and body bound, $size text code units', function* (state) {
		const { manual } = services.get(state.get('size'))!;
		yield async () => do_not_optimize(await manual());
	}).args('size', sizes);
	bench('existing compiled document identity read, $size text code units', function* (state) {
		const { compiled } = services.get(state.get('size'))!;
		yield () => do_not_optimize(service.document(compiled));
	}).args('size', sizes);
});

/** Prepare each index once for both diagnostics, outside the timed functions. */
function routes(count: number) {
	const plan = router.prepare(
		Array.from({ length: count }, (_, index) => ({ kind: 'route' as const, method: 'GET', path: `/items/${index}` })),
	);
	const bounds = { maximumRoutes: count, maximumComparisons: count * (count - 1) / 2, maximumOverlaps: count };
	return { plan, bounds };
}
const counts = [10, 100, 1000];
const indexes = new Map(counts.map((count) => [count, routes(count)]));
group('route diagnostics', () => {
	bench('complete bounded overlap pair scan, $count disjoint routes', function* (state) {
		const { plan, bounds } = indexes.get(state.get('count'))!;
		yield () => do_not_optimize(router.inspect(plan, bounds));
	}).args('count', counts);
	bench('one real indexed match, smaller contract, $count disjoint routes', function* (state) {
		const { plan } = indexes.get(state.get('count'))!;
		yield () => do_not_optimize(router.matchRoute(plan, 'GET', '/items/0'));
	}).args('count', counts);
});
await run();
