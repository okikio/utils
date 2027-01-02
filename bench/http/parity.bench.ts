/** Warm dispatch of the exact independently tested API, gateway policy and scaled route fixtures. @module */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { bench, do_not_optimize, group } from 'mitata';
import { cases, gatewayCases, observe, request, routingCases } from '#fixtures/http-parity/corpus.ts';
import type { CaseType, ParityApiType } from '#fixtures/http-parity/corpus.ts';
import { createHonoApi, createHonoGateway, createHonoRouting } from '#fixtures/http-parity/hono.ts';
import { createUtilsApi, createUtilsGateway, createUtilsRouting } from '#fixtures/http-parity/utils.ts';
import { run } from '#tools/bench/run.ts';

/** One trial consumes every response; creation/warmup/disposal stay outside warm dispatch timing for both candidates. */
async function batch(app: ParityApiType, values: readonly CaseType[], origin?: string): Promise<readonly unknown[]> {
	const output: unknown[] = [];
	for (const value of values) output.push(await observe(await app.fetch(request(value, origin)), value));
	return output;
}

const owners: ParityApiType[] = [];
const fixtures = new Map<
	string,
	{ Utils: ParityApiType; Hono: ParityApiType; values: readonly CaseType[]; origin?: string }
>();
/** Open both candidates before sampling. Their calls consume the same request and response corpus. */
function prepare(
	id: string,
	utils: ParityApiType,
	hono: ParityApiType,
	values: readonly CaseType[],
	origin?: string,
): void {
	owners.push(utils, hono);
	fixtures.set(id, { Utils: utils, Hono: hono, values, origin });
}

try {
	prepare('api', createUtilsApi(), createHonoApi(), cases);
	prepare('gateway', createUtilsGateway(), createHonoGateway(), gatewayCases, 'https://gateway.invalid');
	for (const count of [16, 256, 4096]) {
		prepare(`routes-${count}`, createUtilsRouting(count), createHonoRouting(count), routingCases(count));
	}
	// Mitata advances its first argument fastest. Alternate candidates within each workload.
	const order = Deno.args.includes('--reverse') ? ['Hono', 'Utils'] : ['Utils', 'Hono'];
	group('warm dispatch, complete response corpus', () => {
		bench('$candidate: $workload', function* (state) {
			const fixture = fixtures.get(state.get('workload'))!;
			const app = fixture[state.get('candidate') as 'Utils' | 'Hono'];
			const { values, origin } = fixture;
			yield async () => do_not_optimize(await batch(app, values, origin));
		}).args({ candidate: order, workload: [...fixtures.keys()] }).gc('once');
	});
	await run();
} finally {
	for (const owner of owners.reverse()) await owner.close();
}
