import { run } from '@okikio/tools/bench/package';
import { bench, do_not_optimize, group } from 'mitata';
import { matchPath } from './path.ts';
import { matchRoute, prepareRoutes as prepare, routeKey } from '@okikio/server/http';
import type { RoutePlanInput } from '@okikio/server/http/types';

const routeCounts = [16, 256, 4096];
const fixtures = new Map(routeCounts.map((routeCount) => {
	const routes: RoutePlanInput[] = Array.from(
		{ length: routeCount },
		(_, index) =>
			index % 4 === 0
				? Object.freeze({ kind: 'route' as const, method: 'GET', path: `/companies/${index}` })
				: Object.freeze({
					kind: 'route' as const,
					method: index % 2 === 0 ? 'POST' : 'GET',
					path: `/groups/${index}/companies/:id`,
				}),
	);
	const plan = prepare(routes);
	const requests = Array.from({ length: 256 }, (_, index) => {
		let method = 'GET';
		if (index % 7 === 0) method = 'HEAD';
		else if (index % 3 === 0) method = 'POST';
		let path: string;
		if (index % 11 === 0) path = '/missing';
		else if (index % 5 === 0) path = `/companies/${(index * 4) % routeCount}`;
		else path = `/groups/${(index * 31) % routeCount}/companies/${index}`;
		return { method, path };
	});
	type Match = (method: string, pathname: string) => string | undefined;
	const prepared: Match = (method, pathname) => matchRoute(plan, method, pathname);
	const reference: Match = (method, pathname) => {
		const route = linearMatch(routes, method, pathname);
		return route === undefined ? undefined : routeKey(route);
	};

	/** Match one complete fixed corpus so both candidates receive the same method/path distribution. */
	const batch = (match: Match): number => {
		let total = 0;
		for (const request of requests) total += match(request.method, request.path)?.length ?? 0;
		return total;
	};

	return [routeCount, { batch, prepared, reference }] as const;
}));

group('HTTP routing: 256 requests including HEAD and misses', () => {
	bench('prepared route plan, $routeCount routes', function* (state) {
		const { batch, prepared } = fixtures.get(state.get('routeCount'))!;
		yield () => do_not_optimize(batch(prepared));
	}).args('routeCount', routeCounts);
	bench('linear reference matcher, $routeCount routes', function* (state) {
		const { batch, reference } = fixtures.get(state.get('routeCount'))!;
		yield () => do_not_optimize(batch(reference));
	}).args('routeCount', routeCounts);
});

await run();

/** Deliberately simple independent matcher used only as a performance baseline. */
function linearMatch(input: readonly RoutePlanInput[], method: string, pathname: string): RoutePlanInput | undefined {
	const normalized = method.toUpperCase();
	let fallback: RoutePlanInput | undefined;
	for (const route of input) {
		if (route.kind !== 'route' || !matchPath(route.path, pathname)) continue;
		if (route.method === normalized) return route;
		if (normalized === 'HEAD' && route.method === 'GET') fallback ??= route;
	}
	return fallback;
}
