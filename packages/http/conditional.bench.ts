/** Protocol plans measure policy above native/STD cost references; no body or retry execution is included. */
import { bench, do_not_optimize, group } from 'mitata';
import { ifMatch } from '@std/http/etag';
import { preconditions } from '@okikio/http/response/http';
import { planRetryAfter } from '@okikio/http/retry';
import * as cookie from '@okikio/http/cookie';
import * as schema from '@okikio/schema';
import { run } from '@okikio/tools/bench/package';
const now = Date.parse('2026-11-04T00:00:00Z');

const counts = [1, 100, 1000];
const fixtures = new Map(counts.map((count) => {
	const tags = Array.from({ length: count }, (_, index) => `"tag-${index}"`).join(', ');
	const etag = `"tag-${count - 1}"`;
	const request = new Request('https://test.invalid', { headers: { 'if-match': tags } });
	return [count, { request, etag, tags }] as const;
}));

group('matching last of ordinary tags', () => {
	bench('precondition plan, header lookup and precedence, $count tags', function* (state) {
		const { request, etag } = fixtures.get(state.get('count'))!;
		yield () => do_not_optimize(preconditions(request, { exists: true, etag, now }));
	}).args('count', counts);
	bench('STD scalar comparison only, $count tags', function* (state) {
		const { tags, etag } = fixtures.get(state.get('count'))!;
		yield () => do_not_optimize(ifMatch(tags, etag));
	}).args('count', counts);
});

const advice = 'Wed, 04 Nov 2026 00:00:01 GMT';
group('Retry-After date advice', () => {
	bench(
		'bounded complete plan',
		() => do_not_optimize(planRetryAfter(advice, { now, maximumDelay: 5000, maximumCodeUnits: 128 })),
	);
	bench('native permissive date parse only', () => do_not_optimize(Date.parse(advice)));
});
const Session = cookie.define({
	id: 'bench.session',
	name: '__Host-session',
	description: 'Cookie identity benchmark.',
	value: schema.string(),
	attributes: { path: '/', secure: true, sameSite: 'none' },
});
/** Each cycle owns its Headers; retained occurrences cannot grow across iterations. */
function cookies(): number {
	const headers = new Headers();
	for (let index = 0; index < 100; index++) {
		cookie.set(headers, Session, 'value');
		cookie.remove(headers, Session);
	}
	return headers.getSetCookie().length;
}
bench('100 cookie set/remove pairs, authored identity', () => do_not_optimize(cookies()));
await run();
