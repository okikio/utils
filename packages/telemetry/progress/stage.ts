/**
 * Stage spans: one span per named stage of an operation, such as `http`, then `browser`, then `http` again.
 *
 * A stage is a telemetry span, so a trace sink keeps every stage in the order it ran. When a stage ends, it also sends
 * a `progress.stage.ended` event with its total time and its exclusive time: the total minus the time of stages that ran
 * inside it. Summed exclusive times never count one millisecond twice.
 *
 * @module
 */
import { get } from '../instrument.ts';
import type { ProgressContextType, StageAttributesType, StageType } from './types.ts';

/** Open stages and the start counter of one context. */
interface StackType {
	readonly open: FrameType[];
	sequence: number;
}

/** One open stage. */
interface FrameType {
	readonly name: string;
	readonly started: number;
	/** Total time of stages that ran inside this one. */
	children: number;
}

const stacks = new WeakMap<object, StackType>();

/** Monotonic milliseconds for durations. */
const now = (): number => performance.now();

/**
 * Start a stage span. The returned handle ends it; `await using` ends it when the block exits.
 *
 * Stages nest in the order they start. End inner stages before outer ones; ending an outer stage first ends it, and the
 * inner stage still reports its own time when it ends.
 *
 * @throws {TypeError} When the name is empty.
 */
export function stage(ctx: ProgressContextType, name: string, attributes: StageAttributesType = {}): StageType {
	if (typeof name !== 'string' || name.length === 0) throw new TypeError('A stage needs a name.');
	let stack = stacks.get(ctx);
	if (stack === undefined) stacks.set(ctx, stack = { open: [], sequence: 0 });
	const parent = stack.open.at(-1);
	const frame: FrameType = { name, started: now(), children: 0 };
	const sequence = ++stack.sequence;
	stack.open.push(frame);
	const instrument = get(ctx);
	let release!: () => void;
	const ended = new Promise<void>((resolve) => {
		release = resolve;
	});
	// The span stays open until end() resolves `ended`, so the trace sink sees the stage's real duration.
	const span = instrument.span('progress.stage', { ...attributes, stage: name, sequence }, async () => await ended)
		.catch(() => {});
	let closing: Promise<void> | undefined;
	const owner = stack;

	function end(): Promise<void> {
		if (closing !== undefined) return closing;
		const elapsed = now() - frame.started;
		const index = owner.open.lastIndexOf(frame);
		if (index >= 0) owner.open.splice(index, 1);
		if (parent !== undefined) parent.children += elapsed;
		instrument.notice('progress.stage.ended', {
			...attributes,
			operation_id: ctx.id,
			stage: name,
			sequence,
			...(parent === undefined ? {} : { parent: parent.name }),
			elapsed_ms: elapsed,
			exclusive_ms: Math.max(0, elapsed - frame.children),
		}, 'debug');
		release();
		closing = span;
		return closing;
	}

	return Object.freeze({
		name,
		end,
		[Symbol.asyncDispose]: end,
	});
}
