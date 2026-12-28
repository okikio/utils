// @benchmark optional
/**
 * Native container HTTP round trips at 1, 8 and 32 original-authority calls.
 * Setup/bundling and Docker startup stay outside timings. These results include
 * the Docker port bridge but exclude TLS, SQL and a business storage workload.
 * Opt in explicitly; the ordinary benchmark inventory must not provision Docker.
 */
import { bench, do_not_optimize, group } from 'mitata';
import * as context from '@okikio/context';
import * as duplex from '@okikio/activity/http/duplex';
import { run } from '#tools/bench/run.ts';
import { start } from '#fixtures/duplex/container.ts';
import { attempt, Engine, Work } from '#fixtures/duplex/contracts.ts';

await using host = await start();
await using owner = context.create({ id: 'duplex-container-bench' });
const provider = duplex.create({
	engine: Engine,
	activities: [Work],
	url: host.url,
	allowLoopbackHttp: true,
	headers: () => ({ authorization: `Bearer ${host.token}` }),
	timeoutMs: 15000,
});
let next = 0;
/** Run one attempt and count the calls that came back. */
async function cycle(calls: number): Promise<number> {
	const id = `bench:${++next}`;
	let heartbeats = 0, permissions = 0, effects = 0;
	const result = await provider.run(owner, attempt(owner, { id, mode: 'authority', cleanup: 'automatic', calls }), {
		async heartbeat() {
			heartbeats++;
		},
		permission: {
			maximumChecks: 8,
			async check() {
				permissions++;
				return [{ allowed: true }];
			},
		},
		effect: {
			async emit() {
				effects++;
			},
		},
	});
	if (result.type === 'lost') throw result.reason;
	return heartbeats + permissions + effects;
}
group('native container: heartbeats + permission + effect', () => {
	bench('paired HTTP reverse calls and joined activity cleanup, $calls heartbeats', function* (state) {
		const calls = state.get('calls');
		yield async () => do_not_optimize(await cycle(calls));
	}).args('calls', [1, 8, 32]);
});
await run();
