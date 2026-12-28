import { it } from 'node:test';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as workflow from './mod.ts';
import * as testing from './testing.ts';
import * as replay from './replay/mod.ts';
import { ReplayError } from './history.ts';
const Definition = workflow.define({
	id: 'fixture.work',
	version: '1',
	input: schema.string(),
	result: schema.string(),
});
const Live = workflow.implement(Definition, function* (ctx) {
	yield* workflow.sleep('PT1S');
	return ctx.input;
});
const limits = { maximumEntries: 100, maximumBytes: 100000 };
it('records and replays through the real scheduler without repeating external commands', async () => {
	await using ctx = context.create({ id: 'fixture-owner' });
	let commands = 0;
	const recorded = await testing.run(Live, {
		...limits,
		ctx,
		runId: 'fixture-run',
		input: 'hello',
		scheduler: {
			async command() {
				commands++;
				return workflow.success(Temporal.Instant.from('2026-01-01T00:00:00Z'));
			},
		},
	});
	expect(recorded.value).toBe('hello');
	expect(commands).toBe(1);
	const archive = await testing.encode(recorded.fixture, limits);
	const fixture = await testing.decode(archive, limits);
	expect(Object.isFrozen(fixture.history.entries[0]?.completion)).toBe(true);
	const checked = await replay.check(Live, fixture, { ...limits, ctx });
	expect(checked).toEqual({ value: 'hello', matched: 1, opaqueControls: [] });
	expect(commands).toBe(1);
	const changed = workflow.implement(Definition, function* (ctx) {
		yield* workflow.sleep('PT2S');
		return ctx.input;
	});
	await expect(replay.check(changed, fixture, { ...limits, ctx })).rejects.toBeInstanceOf(ReplayError);
	// deno-lint-ignore require-yield -- A zero-instruction workflow still uses the generator contract.
	const empty = workflow.implement(Definition, function* (ctx) {
		return ctx.input;
	});
	await expect(replay.check(empty, fixture, { ...limits, ctx })).rejects.toMatchObject({
		code: 'extra',
		path: fixture.history.entries[0]!.path,
	});
	await expect(replay.check(Live, { ...fixture, history: { ...fixture.history, entries: [] } }, { ...limits, ctx }))
		.rejects.toMatchObject({ code: 'missing' });
	const newer = workflow.define({ id: Definition.id, version: '2', input: schema.string(), result: schema.string() });
	await expect(replay.check(
		// deno-lint-ignore require-yield -- A version fixture can return without yielding an instruction.
		workflow.implement(newer, function* (ctx) {
			return ctx.input;
		}),
		fixture,
		{ ...limits, ctx },
	)).rejects.toMatchObject({ code: 'definition' });
	const broken = JSON.parse(archive);
	broken.data = broken.data.replace('hello', 'other');
	await expect(testing.decode(JSON.stringify(broken), limits)).rejects.toThrow('integrity');
	await expect(testing.decode(archive, { ...limits, maximumBytes: 10 })).rejects.toBeInstanceOf(RangeError);
	expect(() =>
		testing.freeze({
			...fixture,
			history: { ...fixture.history, entries: [...fixture.history.entries, ...fixture.history.entries] },
		}, limits)
	).toThrow('Duplicate');
});
it('reports saved control boundaries as opaque and keeps nested effects unexecuted during replay', async () => {
	await using ctx = context.create({ id: 'fixture-control' });
	let commands = 0;
	const live = workflow.implement(Definition, function* (ctx) {
		yield* workflow.parallel({ left: workflow.sleep('PT1S'), right: workflow.sleep('PT2S') });
		return ctx.input;
	});
	const recorded = await testing.run(live, {
		...limits,
		ctx,
		runId: 'control-run',
		input: 'parallel',
		scheduler: {
			async command() {
				commands++;
				return workflow.success(Temporal.Instant.from('2026-01-01T00:00:00Z'));
			},
		},
	});
	expect(commands).toBe(2);
	const checked = await replay.check(live, recorded.fixture, { ...limits, ctx });
	expect(checked.opaqueControls).toHaveLength(1);
	expect(commands).toBe(2);
});

it('verifies each nested timer against its path without dispatching new commands', async () => {
	await using ctx = context.create({ id: 'checked-control' });
	const program = (delay: 'PT1S' | 'PT9S') =>
		workflow.implement(Definition, function* (ctx) {
			yield* workflow.parallel({
				left: workflow.map([1, 2], (item) => workflow.sleep(item === 1 ? delay : 'PT2S'), {
					concurrency: 1,
					key: String,
				}),
				right: workflow.sleep('PT3S'),
			});
			return ctx.input;
		});
	let commands = 0;
	const live = program('PT1S');
	const { fixture } = await testing.run(live, {
		...limits,
		ctx,
		runId: 'nested',
		input: 'nested',
		scheduler: {
			async command() {
				commands++;
				return workflow.success(Temporal.Instant.from('2026-01-01T00:00:00Z'));
			},
		},
	});
	const options = { ...limits, ctx, controls: 'verify' as const };
	expect(await replay.check(live, fixture, options)).toEqual({ value: 'nested', matched: 5, opaqueControls: [] });
	const changed = program('PT9S');
	expect((await replay.check(changed, fixture, { ...limits, ctx })).opaqueControls).toHaveLength(1);
	await expect(replay.check(changed, fixture, options)).rejects.toBeInstanceOf(ReplayError);
	// The saved parent must agree with the results reconstructed from its children.
	const root = fixture.history.entries.find((entry) => entry.path.endsWith(':parallel'))!;
	const altered = fixture.history.entries.map((entry) =>
		entry === root
			? { ...entry, completion: { type: 'success' as const, value: { kind: 'undefined' as const } } }
			: entry
	);
	await expect(replay.check(live, { ...fixture, history: { ...fixture.history, entries: altered } }, options))
		.rejects.toMatchObject({ code: 'result', path: root.path });
	const missing = fixture.history.entries.find((entry) => entry.path.includes('/right'))!;
	const entries = fixture.history.entries.filter((entry) => entry !== missing);
	await expect(replay.check(live, { ...fixture, history: { ...fixture.history, entries } }, options)).rejects
		.toMatchObject({ code: 'missing', path: missing.path });
	expect(commands).toBe(3);
});

it('reports a recorded race as opaque when verification requires every branch', async () => {
	await using ctx = context.create({ id: 'race-control' });
	const live = workflow.implement(Definition, function* (ctx) {
		yield* workflow.race({ only: workflow.sleep('PT1S') });
		return ctx.input;
	});
	const { fixture } = await testing.run(live, {
		...limits,
		ctx,
		runId: 'race',
		input: 'race',
		scheduler: {
			async command() {
				return workflow.success(Temporal.Instant.from('2026-01-01T00:00:00Z'));
			},
		},
	});
	const { opaqueControls } = await replay.check(live, fixture, { ...limits, ctx });
	await expect(replay.check(live, fixture, { ...limits, ctx, controls: 'verify' })).rejects.toMatchObject({
		code: 'opaque',
		path: opaqueControls[0],
	});
});

it('preserves undefined input with an explicit archive marker', async () => {
	await using ctx = context.create({ id: 'fixture-undefined' });
	const Definition = workflow.define({
		id: 'fixture.undefined',
		version: '1',
		input: schema.optional(schema.string()),
		result: schema.boolean(),
	});
	const Live = workflow.implement(Definition, function* (ctx) {
		yield* workflow.sleep('PT1S');
		return ctx.input === undefined;
	});
	let commands = 0;
	const recorded = await testing.run(Live, {
		...limits,
		ctx,
		input: undefined,
		runId: 'undefined-run',
		scheduler: {
			async command() {
				commands++;
				return workflow.success(Temporal.Instant.from('2026-01-01T00:00:00Z'));
			},
		},
	});
	expect(recorded.fixture.input).toEqual({ kind: 'undefined' });
	expect(commands).toBe(1);
	const fixture = await testing.decode(await testing.encode(recorded.fixture, limits), limits);
	expect((await replay.check(Live, fixture, { ...limits, ctx })).value).toBe(true);
	expect(commands).toBe(1);
});

it('rejects reordered names and changed results even when both timers returned the same instant', async () => {
	await using ctx = context.create({ id: 'ordered' });
	const original = workflow.handler(Definition, function* () {
		yield* workflow.sleep('PT1S', { key: 'z' });
		yield* workflow.sleep('PT1S', { key: 'a' });
		return 'done';
	});
	const reversed = workflow.handler(Definition, function* () {
		yield* workflow.sleep('PT1S', { key: 'a' });
		yield* workflow.sleep('PT1S', { key: 'z' });
		return 'done';
	});
	const options = { ...limits, ctx, controls: 'verify' as const };
	const { fixture } = await testing.run(original, {
		...options,
		runId: 'order',
		input: '',
		scheduler: {
			async command() {
				return workflow.success(Temporal.Instant.from('2026-01-01T00:00:00Z'));
			},
		},
	});
	const saved = await testing.decode(await testing.encode(fixture, limits), limits);
	expect((await replay.check(original, saved, options)).value).toBe('done');
	await expect(replay.check(reversed, saved, options)).rejects.toMatchObject({ code: 'order' });
	const changed = workflow.handler(Definition, function* () {
		yield* workflow.sleep('PT1S', { key: 'z' });
		yield* workflow.sleep('PT1S', { key: 'a' });
		return 'different';
	});
	await expect(replay.check(changed, saved, options)).rejects.toMatchObject({ code: 'result' });
	const legacy = { format: 1 as const, definition: saved.definition, input: saved.input, history: saved.history };
	await expect(replay.check(original, legacy, options)).rejects.toMatchObject({ code: 'legacy' });
});
