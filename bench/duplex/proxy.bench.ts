// @benchmark optional
/**
 * Measure cold native Fetch callers through a trusted TLS nginx edge to a real container.
 * Certificate generation and container startup are outside timing. Each iteration includes
 * caller process startup, TLS connection setup, original authority round trips and joined cleanup.
 * This is not comparable to the warm socket-only benchmark and sets no latency threshold.
 */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '#tools/bench/run.ts';
import { open } from '#fixtures/duplex/proxy.ts';
import { call } from '#fixtures/duplex/caller.ts';
import { until } from '../../tests/workflows/fixtures/evidence.ts';

await using edge = await open();
let sequence = 0;
/** Open a caller, finish one attempt and close it. */
async function cycle(calls: number): Promise<number> {
	const id = `tls-bench:${++sequence}`;
	await using caller = call({
		url: `${edge.origin}/attempt`,
		ca: edge.ca,
		token: edge.host.token,
		input: { id, mode: 'authority', cleanup: 'automatic', calls },
	});
	do_not_optimize(await caller.done);
	return calls + 2;
}
/** Include dispatch, observation, explicit cancellation and the provider's real cleanup receipt. */
async function cancel(): Promise<string> {
	const id = `tls-cancel:${++sequence}`;
	await using caller = call({
		url: `${edge.origin}/attempt`,
		ca: edge.ca,
		token: edge.host.token,
		input: { id, mode: 'wait', cleanup: 'automatic' },
	});
	await until(async () => (await edge.host.metrics()).waiting.includes(id), 'TLS benchmark provider waiting', 12000);
	await caller.cancel();
	const result = (await caller.done).find((value) => value.type === 'result')!;
	return result.result!.type;
}
group('trusted TLS edge: heartbeats + permission + effect', () => {
	bench('cold native caller, TLS and proxied activity, $calls heartbeats', function* (state) {
		const calls = state.get('calls');
		yield async () => do_not_optimize(await cycle(calls));
	}).args('calls', [1, 8, 32]);
});
group('trusted TLS edge: cancel and join', () => {
	bench('cold caller, dispatch, cancel and cleanup', async () => do_not_optimize(await cancel()));
});
await run();
