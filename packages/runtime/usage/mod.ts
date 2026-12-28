/**
 * Read how much CPU, memory, storage I/O and network a process or its cgroup used.
 *
 * A job can report that it used 2.4 seconds of CPU and peaked at 96 MiB. `read()` takes one reading from Linux
 * `/proc` and cgroup v2 files. `delta()` subtracts two readings, `measure()` wraps one call, and `sample()` reads on an
 * interval. Every counter is an exact bigint. A counter this host cannot read is `'unavailable'`, never zero, so a
 * caller cannot mistake a missing reading for no usage.
 *
 * Deno 2 reads `/proc` and `/sys` only with `--allow-all`. Without it, and on hosts other than Linux, every counter is
 * `'unavailable'`; a denied read never throws.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as usage from '@okikio/runtime/usage';
 * await using ctx = context.create({ id: 'build' });
 * const { usage: used } = await usage.measure(ctx, { pid: 'self' }, async () => {
 *   new Uint8Array(1 << 20).fill(1);
 * });
 * console.log(typeof used.wallNs);
 * ```
 *
 * @module
 */
import type { Context } from '@okikio/context';
import { readCgroup } from './cgroup.ts';
import { readProcess } from './proc.ts';
import type { CounterType, ReadOptionsType, UsageDeltaType, UsageTargetType, UsageType } from './types.ts';

/** Default target: this process. */
const SELF: UsageTargetType = Object.freeze({ pid: 'self' });

/** Read the usage of a process (default: this process) or of the current cgroup. */
export async function read(target: UsageTargetType = SELF, options: ReadOptionsType = {}): Promise<UsageType> {
	const root = options.root ?? '/';
	const at = (options.now ?? (() => new Date().toISOString()))();
	if ('cgroup' in target) {
		const [group, own] = await Promise.all([readCgroup(root), readProcess(root, 'self')]);
		return Object.freeze({
			at,
			scope: 'cgroup',
			cpu: Object.freeze(group.cpu),
			memory: Object.freeze(group.memory),
			io: Object.freeze(group.io),
			net: Object.freeze({ scope: 'namespace', ...own.net }),
			...(group.pressure === undefined ? {} : { pressure: Object.freeze(group.pressure) }),
		});
	}
	if (target.pid !== 'self' && (!Number.isSafeInteger(target.pid) || target.pid < 1)) {
		throw new RangeError('Usage pid must be a positive integer or "self".');
	}
	const own = await readProcess(root, target.pid);
	return Object.freeze({
		at,
		scope: 'process',
		cpu: Object.freeze({ ...own.cpu, throttledNs: 'unavailable' }),
		memory: Object.freeze({ ...own.memory, currentBytes: own.memory.rssBytes }),
		io: Object.freeze(own.io),
		net: Object.freeze({ scope: 'namespace', ...own.net }),
	});
}

/**
 * Subtract reading `a` from reading `b`.
 *
 * A counter that went backwards, such as after a process restart reused its pid, gives `'unavailable'`. Memory values
 * are levels, not counters: the result keeps the second reading's levels and the larger peak.
 *
 * @throws {TypeError} When the readings have different scopes.
 */
export function delta(a: UsageType, b: UsageType): UsageDeltaType {
	if (a.scope !== b.scope) throw new TypeError('Usage delta needs two readings of one scope.');
	const wallMs = Date.parse(b.at) - Date.parse(a.at);
	const elapsed = Number.isFinite(wallMs) && wallMs > 0;
	return Object.freeze({
		from: a.at,
		to: b.at,
		scope: b.scope,
		wallNs: elapsed ? BigInt(Math.round(wallMs)) * 1_000_000n : 0n,
		cpu: Object.freeze({
			userNs: minus(a.cpu.userNs, b.cpu.userNs),
			systemNs: minus(a.cpu.systemNs, b.cpu.systemNs),
			throttledNs: minus(a.cpu.throttledNs, b.cpu.throttledNs),
		}),
		memory: Object.freeze({
			rssBytes: b.memory.rssBytes,
			peakBytes: larger(a.memory.peakBytes, b.memory.peakBytes),
			currentBytes: b.memory.currentBytes,
		}),
		io: Object.freeze({
			readBytes: minus(a.io.readBytes, b.io.readBytes),
			writeBytes: minus(a.io.writeBytes, b.io.writeBytes),
		}),
		net: Object.freeze({
			scope: 'namespace',
			rxBytes: minus(a.net.rxBytes, b.net.rxBytes),
			txBytes: minus(a.net.txBytes, b.net.txBytes),
		}),
	});
}

/**
 * Read on an interval until the context ends.
 *
 * The first reading comes at once. `memory.peakBytes` of each yielded reading is the largest peak or resident size
 * seen so far, so a short spike between two process peaks still shows.
 */
export async function* sample(
	ctx: Context,
	target: UsageTargetType,
	options: { readonly intervalMs: number } & ReadOptionsType,
): AsyncIterable<UsageType> {
	if (!Number.isSafeInteger(options.intervalMs) || options.intervalMs < 1) {
		throw new RangeError('Usage intervalMs must be a positive integer.');
	}
	let peak: CounterType = 'unavailable';
	while (!ctx.signal.aborted) {
		const reading = await read(target, options);
		peak = larger(peak, larger(reading.memory.peakBytes, reading.memory.rssBytes));
		yield Object.freeze({ ...reading, memory: Object.freeze({ ...reading.memory, peakBytes: peak }) });
		try {
			await ctx.clock.sleep(options.intervalMs, ctx.signal);
		} catch (error) {
			if (ctx.signal.aborted) return;
			throw error;
		}
	}
}

/** The call outcome stays available even if the final reading fails. */
export type OutcomeType<T> =
	& ({ readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown })
	& ({ readonly usage: UsageDeltaType } | { readonly readingError: unknown });

/**
 * Measure work that can fail or be cancelled. Inspect `ok` for its result and `'usage' in result` for the counters.
 * A cancelled context or a failed first reading prevents the call and rejects. Once the call starts, a failed
 * final reading cannot replace its result. A missing counter within a successful reading stays unavailable.
 */
export async function settle<T>(
	ctx: Context,
	target: UsageTargetType,
	fn: () => Promise<T>,
	options: ReadOptionsType = {},
): Promise<OutcomeType<T>> {
	if (ctx.signal.aborted) throw ctx.signal.reason;
	const before = await read(target, options);
	if (ctx.signal.aborted) throw ctx.signal.reason;
	const started = performance.now();
	let result: { ok: true; value: T } | { ok: false; error: unknown };
	try {
		result = { ok: true, value: await fn() };
	} catch (error) {
		result = { ok: false, error };
	}
	const wallNs = BigInt(Math.round((performance.now() - started) * 1_000_000));
	try {
		const after = await read(target, options);
		const usage = Object.freeze({ ...delta(before, after), wallNs });
		return Object.freeze({ ...result, usage });
	} catch (readingError) {
		return Object.freeze({ ...result, readingError });
	}
}

/**
 * Run `fn` and return its value with the usage of `target` over the call.
 *
 * Wall time comes from the monotonic `performance.now()`, not from the reading instants. A process that ends during
 * the call cannot be read afterwards, so measure a child process from the parent's cgroup instead.
 */
export async function measure<T>(
	ctx: Context,
	target: UsageTargetType,
	fn: () => Promise<T>,
	options: ReadOptionsType = {},
): Promise<{ readonly value: T; readonly usage: UsageDeltaType }> {
	const result = await settle(ctx, target, fn, options);
	if (!result.ok) throw result.error;
	if ('readingError' in result) throw result.readingError;
	return Object.freeze({ value: result.value, usage: result.usage });
}

/** Subtract two counters, or give unavailable when one is missing or the counter went backwards. */
function minus(a: CounterType, b: CounterType): CounterType {
	if (a === 'unavailable' || b === 'unavailable' || b < a) return 'unavailable';
	return b - a;
}

/** Larger of two levels; an unavailable level loses to an available one. */
function larger(a: CounterType, b: CounterType): CounterType {
	if (a === 'unavailable') return b;
	if (b === 'unavailable') return a;
	return a > b ? a : b;
}

export { decode, encode, UsageSchema } from './schema.ts';
export type { CounterWireType, JsonReader, UsageWireType } from './schema.ts';
export type {
	CounterType,
	PressureType,
	ReadOptionsType,
	UsageDeltaType,
	UsageTargetType,
	UsageType,
} from './types.ts';
