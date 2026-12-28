/** Separate native event observation cost from explicitly bounded push-to-stream conversion. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { EventBus } from '@okikio/observables/events';
import { observe, readable } from './events.ts';
import { run } from '@okikio/tools/bench/package';

async function consume(count: number, queued: boolean): Promise<number> {
	using bus = new EventBus<number>();
	let total = 0;
	const stream = queued ? readable(bus.events, { maximumItems: count, overflow: 'error' }) : undefined;
	using _subscription = queued ? undefined : bus.subscribe((value) => {
		total += value;
	});
	for (let index = 0; index < count; index++) bus.emit(1);
	bus.close();
	if (stream) { for await (const value of stream) total += value; }
	return total;
}

function dispatch(count: number, adapted: boolean): number {
	const target = new EventTarget();
	let total = 0;
	const listener = (): void => {
		total++;
	};
	using _subscription = adapted ? observe(target, 'value').subscribe(listener) : undefined;
	if (!adapted) target.addEventListener('value', listener);
	for (let index = 0; index < count; index++) target.dispatchEvent(new Event('value'));
	if (!adapted) target.removeEventListener('value', listener);
	return total;
}

const sizes = [64, 1024];
group('native EventTarget dispatches; equal listener lifetime', () => {
	bench('Observable native-event adapter ($events events)', function* (state) {
		const events = state.get('events');
		yield () => do_not_optimize(dispatch(events, true));
	}).args('events', sizes);
	bench('direct native listener ($events events)', function* (state) {
		const events = state.get('events');
		yield () => do_not_optimize(dispatch(events, false));
	}).args('events', sizes);
});
group('EventBus values; synchronous burst then completion', () => {
	bench('bounded lossless Web Stream; queued async consumption ($events events)', function* (state) {
		const events = state.get('events');
		yield async () => do_not_optimize(await consume(events, true));
	}).args('events', sizes);
	bench('direct synchronous subscription; no queue or piping contract ($events events)', function* (state) {
		const events = state.get('events');
		yield async () => do_not_optimize(await consume(events, false));
	}).args('events', sizes);
});
await run();
