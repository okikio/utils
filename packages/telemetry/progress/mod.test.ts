import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as telemetry from '../mod.ts';
import * as instrument from '../instrument.ts';
import * as progress from './mod.ts';

/** A context whose instrument delivers to the given reporter. */
function context(id: string, reporter: telemetry.Reporter) {
	return { id, instrument: instrument.create({ reporter }) };
}

/** Wait a number of real milliseconds. */
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('@okikio/telemetry/progress', () => {
	it('reports progress as one event per call', async () => {
		const output = telemetry.memory();
		const ctx = context('run-1', output);
		progress.report(ctx, { done: 2, total: 5, stage: 'http', detail: { url: '/a' } });
		await ctx.instrument.flush();
		expect(output.records[0]!.name).toBe('progress.report');
		expect(output.records[0]!.fields).toMatchObject({ run: 'run-1', done: 2, total: 5, stage: 'http' });
		expect(() => progress.report(ctx, { done: 3, total: 2 })).toThrow(RangeError);
	});

	it('keeps stage order in the trace and counts stage time once', async () => {
		const output = telemetry.memory();
		const ctx = context('run-2', output);
		const outer = progress.stage(ctx, 'http');
		await pause(5);
		{
			await using _inner = progress.stage(ctx, 'browser');
			await pause(20);
		}
		await outer.end();
		await progress.stage(ctx, 'http').end();
		await ctx.instrument.flush();
		const spans = output.records.filter((event) => event.name === 'progress.stage.started');
		expect(spans.map((event) => event.fields.stage)).toEqual(['http', 'browser', 'http']);
		const ended = output.records.filter((event) => event.name === 'progress.stage.ended');
		const http = ended.find((event) => event.fields.sequence === 1)!.fields;
		const browser = ended.find((event) => event.fields.sequence === 2)!.fields;
		expect(browser.parent).toBe('http');
		expect(browser.exclusive_ms).toBe(browser.elapsed_ms);
		expect(http.elapsed_ms as number).toBeGreaterThanOrEqual(browser.elapsed_ms as number);
		expect(http.exclusive_ms as number).toBeCloseTo((http.elapsed_ms as number) - (browser.elapsed_ms as number), 5);
		expect(outer.end()).toBe(outer.end());
	});

	it('writes only the newest snapshot of a key', async () => {
		const writes: number[] = [];
		let release!: () => void;
		const gate = new Promise<void>((resolve) => release = resolve);
		const sink = progress.latest({
			bytesPerRun: 4096,
			async write(_key, snapshot) {
				writes.push(snapshot.done);
				if (writes.length === 1) await gate;
			},
		});
		const ctx = context('run-3', sink);
		for (let done = 1; done <= 5; done++) progress.report(ctx, { done, total: 5 });
		// Let the reports reach the sink while the first write is still held open.
		await pause(5);
		release();
		await ctx.instrument.flush();
		expect(writes).toEqual([1, 5]);
	});

	it('drops detail first, then whole snapshots, to stay under the byte budget', async () => {
		const saved = new Map<string, progress.SnapshotType>();
		const sink = progress.latest({
			bytesPerRun: 120,
			async write(key, snapshot) {
				saved.set(key.job ?? '', snapshot);
			},
		});
		const ctx = context('run-4', sink);
		progress.report(ctx, { done: 1, key: { run: 'run-4', job: 'a' }, detail: 'x'.repeat(200) });
		progress.report(ctx, { done: 1, key: { run: 'run-4', job: 'b' } });
		progress.report(ctx, { done: 1, key: { run: 'run-4', job: 'c' }, stage: 's'.repeat(80) });
		await ctx.instrument.flush();
		await sink.flush();
		expect(saved.get('a')).toMatchObject({ done: 1 });
		expect(saved.get('a')!.detail).toBeUndefined();
		expect(saved.has('b')).toBe(true);
		expect(saved.has('c')).toBe(false);
		expect(sink.dropped).toBe(1);
		sink.forget('run-4');
	});

	it('counts a failed write and keeps writing later snapshots', async () => {
		let calls = 0;
		const sink = progress.latest({
			bytesPerRun: 1024,
			async write() {
				if (++calls === 1) throw new Error('store unavailable');
			},
		});
		const ctx = context('run-5', sink);
		progress.report(ctx, { done: 1 });
		await ctx.instrument.flush();
		await sink.flush();
		progress.report(ctx, { done: 2 });
		await ctx.instrument.flush();
		await sink.flush();
		expect(sink.failed).toBe(1);
		expect(calls).toBe(2);
	});
});
