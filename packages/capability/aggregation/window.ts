/** Elapsed event-time windows. These definitions start no timers. @module */
import { elapsed } from '@okikio/duration';

/** Portable milliseconds with an explicit alignment relative to the Unix epoch. */
export interface WindowType {
	/** Fixed windows do not overlap; sliding windows may overlap. */
	readonly kind: 'fixed' | 'sliding';
	/** Positive whole milliseconds in each half-open window. */
	readonly duration: number;
	/** Positive whole milliseconds between window starts. */
	readonly step: number;
	/** Alignment in milliseconds, normalized into one step. */
	readonly offset: number;
}
/** One reporting interval includes start and excludes end. */
export interface PeriodType {
	/** Inclusive first millisecond. */
	readonly start: number;
	/** Exclusive end in milliseconds. */
	readonly end: number;
}
/** Alignment is elapsed time, independent of a locale or calendar. */
export interface WindowOptions {
	/** Millisecond offset from the Unix epoch. @default 0 */
	readonly offset?: number;
}

/** Divide event time into non-overlapping periods. An elapsed day always contains 24 hours. */
export function fixed(duration: import('@okikio/duration').DurationInput, options: WindowOptions = {}): WindowType {
	const width = milliseconds(duration);
	return Object.freeze({ kind: 'fixed', duration: width, step: width, offset: offset(options.offset ?? 0, width) });
}

/** Evaluate overlapping periods. One observation can contribute to at most 1024 windows. */
export function sliding(
	options: WindowOptions & {
		readonly duration: import('@okikio/duration').DurationInput;
		readonly step: import('@okikio/duration').DurationInput;
	},
): WindowType {
	const duration = milliseconds(options.duration), step = milliseconds(options.step);
	if (step > duration || overlaps(duration, step) > 1024) {
		throw new RangeError('Sliding windows require step <= duration and at most 1024 overlaps.');
	}
	return Object.freeze({ kind: 'sliding', duration, step, offset: offset(options.offset ?? 0, step) });
}

/** Validate a serialized window before reading a data source. @internal */
export function prepare(input: WindowType): WindowType {
	if (input.kind !== 'fixed' && input.kind !== 'sliding') throw new TypeError('Unknown elapsed window kind.');
	const duration = positive(input.duration), step = positive(input.step);
	if ((input.kind === 'fixed' && duration !== step) || step > duration || overlaps(duration, step) > 1024) {
		throw new RangeError('The window step is incompatible with its duration.');
	}
	return Object.freeze({ kind: input.kind, duration, step, offset: offset(input.offset, step) });
}

/** Assign a timestamp without rounding event time or accepting unsafe integer arithmetic. @internal */
export function periods(window: WindowType, at: number): readonly PeriodType[] {
	if (!Number.isSafeInteger(at) || !Number.isSafeInteger(at - window.offset)) {
		throw new RangeError('Event time must be an exact millisecond timestamp.');
	}
	const step = BigInt(window.step), width = BigInt(window.duration), alignment = BigInt(window.offset);
	const relative = BigInt(at) - alignment;
	// BigInt division truncates toward zero; negative timestamps need floor division.
	const quotient = relative / step - (relative < 0n && relative % step !== 0n ? 1n : 0n);
	const latest = quotient * step + alignment;
	const result: PeriodType[] = [];
	for (let index = 0; index < overlaps(window.duration, window.step); index++) {
		const first = latest - BigInt(index) * step, last = first + width;
		const start = Number(first), end = Number(last);
		if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
			throw new RangeError('A window exceeds the exact millisecond range.');
		}
		if (at >= start && at < end) result.push(Object.freeze({ start, end }));
	}
	return Object.freeze(result);
}

/** Named duration helpers remain the sole duration parser. */
function milliseconds(input: import('@okikio/duration').DurationInput): number {
	return positive(elapsed(input));
}
/** Sub-millisecond windows need a separate instant representation. */
function positive(value: number): number {
	if (!Number.isSafeInteger(value) || value <= 0) {
		throw new RangeError('Window durations require positive whole milliseconds.');
	}
	return value;
}
/** Normalize alignment without changing its equivalence class. */
function offset(value: number, step: number): number {
	if (!Number.isSafeInteger(value)) throw new RangeError('A window offset must be an exact millisecond count.');
	const remainder = BigInt(value) % BigInt(step);
	return Number(remainder < 0n ? remainder + BigInt(step) : remainder);
}

/** Integer ceiling division preserves the overlap bound near Number's precision limit. */
function overlaps(duration: number, step: number): number {
	return Number((BigInt(duration) + BigInt(step) - 1n) / BigInt(step));
}
