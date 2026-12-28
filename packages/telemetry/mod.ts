/**
 * Report what an operation is doing with fields such as a request ID. Reporter failures stay separate from
 * the operation's result.
 *
 * Use a memory reporter to inspect events, then select a LogTape or OpenTelemetry adapter. A scope adds
 * shared fields. A bounded buffer can retain recent events until a failure makes them useful.
 *
 * Applications configure exporters and logging. Events cannot grant permission, settle a job, or prove
 * that an external write committed.
 *
 * @example
 * ```ts
 * import * as telemetry from '@okikio/telemetry';
 * const output = telemetry.memory();
 * const buffered = telemetry.buffer(output, { capacity: 2, maximumKeys: 64, maximumRecords: 1024 });
 * const scope = telemetry.create(buffered, { fields: { request_id: 'request-1' } });
 * await scope.report({ name: 'import.started', level: 'debug' });
 * await scope.report({ name: 'import.failed', level: 'error' });
 * console.log(output.records.map((event) => event.name).join(','));
 * ```
 *
 * @module
 */
import * as json from '@okikio/collection/record/json';
import * as faultCore from '@okikio/result/fault';
import type {
	ContextFieldsInput,
	Event,
	EventInput,
	Fields,
	Level,
	ProjectionOptions,
	Reporter,
	ReporterErrorHandler,
	Scope,
	ScopeOptions,
	TraceFields,
	Value,
} from './types.ts';
import { assertEventName, assertLevel, assertReporter, LEVEL_RANK } from './assert.ts';

/** Reporter that intentionally drops every record. */
export const noop: Readonly<{ report(): void }> = Object.freeze({ report() {} } satisfies Reporter);

/** Send events to a callback or a reporter with optional flush support. Child scopes reuse the same destination. */
export function create(destination: Reporter | Reporter['report'] = noop, options: ScopeOptions = {}): Scope {
	const reporter: Reporter = typeof destination === 'function' ? { report: destination } : destination;
	assertReporter(reporter);
	const projection = Object.freeze({ ...options.projection });
	const fields = freezeFields(options.fields ?? {}, projection);
	const now = options.now ?? isoNow;
	if (typeof now !== 'function') throw new TypeError('Telemetry now must be a function.');
	const onReporterError = options.onReporterError;
	if (onReporterError !== undefined && typeof onReporterError !== 'function') {
		throw new TypeError('Telemetry reporter error observer must be a function.');
	}

	return scope(reporter, fields, now, onReporterError, projection);
}

/** Create one immutable telemetry record without delivering it. */
export function event(
	input: EventInput,
	fields: Fields = {},
	now: () => string = isoNow,
	projection: ProjectionOptions = {},
): Event {
	assertEventName(input.name);
	const level = input.level ?? 'info';
	assertLevel(level);
	const at = input.at ?? now();
	if (typeof at !== 'string' || at.length === 0) {
		throw new TypeError('Telemetry event timestamp must be a non-empty string.');
	}
	const merged = mergeFields(projection, fields, input.fields ?? {});
	const projected = input.fault ??
		(input.error === undefined ? undefined : faultCore.encode(input.error, input.faultOptions));
	const frozenFault = projected === undefined ? undefined : freezeValue(json.copy(projected, projection));
	return Object.freeze({
		kind: 'telemetry-event',
		name: input.name,
		level,
		message: input.message ?? input.name,
		at,
		fields: merged,
		...(frozenFault === undefined ? {} : { fault: frozenFault }),
		...(input.error instanceof Error ? { error: input.error } : {}),
	});
}

/** Project the shared execution context into stable telemetry correlation fields. */
export function contextFields(ctx: ContextFieldsInput): Fields {
	if (ctx === null || typeof ctx !== 'object') throw new TypeError('Telemetry context projection requires a context.');
	return freezeFields({
		operation_id: ctx.id,
		...(ctx.traceId === undefined ? {} : { trace_id: ctx.traceId }),
		...(ctx.deploymentId === undefined ? {} : { deployment_id: ctx.deploymentId }),
		...(ctx.idempotencyKey === undefined ? {} : { idempotency_key: ctx.idempotencyKey }),
		started_at: ctx.startedAt.toString(),
		...(ctx.deadline === undefined ? {} : { deadline_at: ctx.deadline.toString() }),
	});
}

/** Merge trace fields from an instrumentation adapter with caller-owned fields. */
export function traceFields(trace: TraceFields | undefined): Fields {
	if (trace === undefined) return Object.freeze({});
	return freezeFields({
		...(trace.trace_id === undefined ? {} : { trace_id: trace.trace_id }),
		...(trace.span_id === undefined ? {} : { span_id: trace.span_id }),
		...(trace.trace_flags === undefined ? {} : { trace_flags: trace.trace_flags }),
		...(trace.trace_state === undefined ? {} : { trace_state: trace.trace_state }),
	});
}

/** Return whether one severity is at least as important as another. */
export function atLeast(level: Level, threshold: Level): boolean {
	assertLevel(level);
	assertLevel(threshold);
	return LEVEL_RANK[level] >= LEVEL_RANK[threshold];
}

/** Build one immutable nested scope while preserving reporter and error policy. @internal */
function scope(
	reporter: Reporter,
	fields: Fields,
	now: () => string,
	onReporterError: ReporterErrorHandler | undefined,
	projection: ProjectionOptions,
): Scope {
	return Object.freeze({
		fields,
		/** Validate and build the event first; contain delivery failures without hiding malformed event input. */
		async report(input: EventInput): Promise<Event> {
			const value = event(input, fields, now, projection);
			try {
				await reporter.report(value);
			} catch (error) {
				try {
					await onReporterError?.(error, value);
				} catch { /* telemetry failure observation is non-authoritative */ }
			}
			return value;
		},
		child(extra: Fields): Scope {
			return scope(reporter, mergeFields(projection, fields, extra), now, onReporterError, projection);
		},
		async flush(): Promise<void> {
			try {
				await reporter.flush?.();
			} catch (error) {
				try {
					await onReporterError?.(error);
				} catch { /* telemetry failure observation is non-authoritative */ }
			}
		},
	});
}

/** Merge field maps without invoking accessor properties. @internal */
function mergeFields(projection: ProjectionOptions, ...sources: readonly Fields[]): Fields {
	const output: Record<string, Value> = Object.create(null);
	for (const fields of sources) {
		const snapshot = snapshotFields(fields, projection);
		for (const [key, value] of Object.entries(snapshot)) output[key] = value;
	}
	return snapshotFields(output, projection);
}

/** Snapshot one structured field map without invoking accessor properties. @internal */
function freezeFields(fields: Fields, projection: ProjectionOptions = {}): Fields {
	return snapshotFields(fields, projection);
}

/** Use the shared JSON limits so cycles, aliases and aggregate text have one bounded-copy owner. */
function snapshotFields(fields: Fields, projection: ProjectionOptions): Fields {
	if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
		throw new TypeError('Telemetry fields must be a record.');
	}
	const copied = json.copy(fields, projection) as Fields;
	for (const key of Object.keys(copied)) {
		if (key.length === 0) throw new TypeError('Telemetry field names cannot be empty.');
	}
	return freezeValue(copied) as Fields;
}

/** Freeze only the already-validated, bounded copy; never visit the caller's live object a second time. */
function freezeValue(value: Value): Value {
	if (value !== null && typeof value === 'object') {
		for (const child of Object.values(value)) freezeValue(child);
		Object.freeze(value);
	}
	return value;
}

/** Runtime-neutral wall-clock fallback used only when the caller does not provide a clock. @internal */
function isoNow(): string {
	return new Date().toISOString();
}

export type {
	BufferedReporter,
	BufferOptions,
	ContextFieldsInput,
	Event,
	EventInput,
	Fields,
	Level,
	MemoryReporter,
	ProjectionOptions,
	Reporter,
	ReporterErrorHandler,
	Scope,
	ScopeOptions,
	TraceFields,
	Value,
} from './types.ts';

export { buffer } from './buffer.ts';

export { fanout, memory } from './sinks.ts';
