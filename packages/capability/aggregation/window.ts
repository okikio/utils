/** Elapsed event-time windows. These definitions start no timers. @module */
import { elapsed } from '@okikio/duration';
import { temporal } from '@okikio/duration/temporal';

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
/** Calendar unit in the selected time zone. Weeks start on Monday. */
export type CalendarUnit = 'day' | 'week' | 'month';

/** One local calendar window, whose elapsed length can vary across clock changes. */
export interface CalendarWindowType {
	/** Selects calendar arithmetic when the report groups a timestamp. */
	readonly kind: 'calendar';
	/** Length in local calendar days, ISO weeks, or months. */
	readonly unit: CalendarUnit;
	/** Time zone used to find the start of each local date. */
	readonly timeZone: string;
}

/** The report can group readings by an elapsed interval or by a local calendar period. */
export type ReportingWindowType = WindowType | CalendarWindowType;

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

/** Group by local day, ISO week, or month using an explicit time zone. */
export function calendar(unit: CalendarUnit, timeZone: string): CalendarWindowType {
	if (unit !== 'day' && unit !== 'week' && unit !== 'month') throw new TypeError('Unknown calendar unit.');
	// Resolve the zone at declaration time, even if the eventual source is empty.
	const zone = temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(timeZone).timeZoneId;
	return Object.freeze({ kind: 'calendar', unit, timeZone: zone });
}

function calendarPeriod(window: CalendarWindowType, at: number): PeriodType {
	const date = temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(window.timeZone).toPlainDate();
	let first = date;
	if (window.unit === 'month') first = date.with({ day: 1 });
	else if (window.unit === 'week') first = date.subtract({ days: date.dayOfWeek - 1 });
	// Resolve each calendar boundary independently. Adding 24 elapsed hours to the start would shift the end at DST.
	const next = first.add(window.unit === 'month' ? { months: 1 } : { days: window.unit === 'week' ? 7 : 1 });
	return Object.freeze({
		start: first.toZonedDateTime(window.timeZone).epochMilliseconds,
		end: next.toZonedDateTime(window.timeZone).epochMilliseconds,
	});
}

/** Validate a serialized window before reading a data source. @internal */
export function prepare(input: ReportingWindowType): ReportingWindowType {
	if (input.kind === 'calendar') return calendar(input.unit, input.timeZone);
	if (input.kind !== 'fixed' && input.kind !== 'sliding') throw new TypeError('Unknown elapsed window kind.');
	const duration = positive(input.duration), step = positive(input.step);
	if ((input.kind === 'fixed' && duration !== step) || step > duration || overlaps(duration, step) > 1024) {
		throw new RangeError('The window step is incompatible with its duration.');
	}
	return Object.freeze({ kind: input.kind, duration, step, offset: offset(input.offset, step) });
}

/** Assign a timestamp without rounding event time or accepting unsafe integer arithmetic. @internal */
export function periods(window: ReportingWindowType, at: number): readonly PeriodType[] {
	if (window.kind === 'calendar') {
		if (!Number.isSafeInteger(at)) throw new RangeError('Event time must be an exact millisecond timestamp.');
		return Object.freeze([calendarPeriod(window, at)]);
	}
	if (!Number.isSafeInteger(at) || !Number.isSafeInteger(at - window.offset)) {
		throw new RangeError('Event time must be an exact millisecond timestamp.');
	}
	const step = BigInt(window.step), width = BigInt(window.duration), alignment = BigInt(window.offset);
	const relative = BigInt(at) - alignment;
	// BigInt division truncates toward zero; negative timestamps need floor division.
	const roundDown = relative < 0n && relative % step !== 0n;
	const quotient = relative / step - (roundDown ? 1n : 0n);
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
