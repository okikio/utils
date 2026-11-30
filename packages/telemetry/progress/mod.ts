/**
 * Report progress as telemetry, and keep the latest snapshot per run beside the full trace.
 *
 * A crawl fetches pages over HTTP, then renders some in a browser, then fetches again. A person watching it wants the
 * current count, and someone fixing it later wants the whole order of stages. Both come from one source:
 *
 * ```text
 *  activity code ── stage(ctx, 'http') ──── span "progress.stage" ─────┬─► trace sink: every stage, in order
 *                └─ report(ctx, { done, total }) ─ "progress.report" ┘
 *                                                                    └─► latest(): newest snapshot per run and job
 * ```
 *
 * Progress is telemetry. A full sink may drop a report, and that is allowed. Billing data never goes here; it goes
 * to meters, which are never dropped.
 *
 * @example
 * ```ts
 * import * as instrument from '@okikio/telemetry/instrument';
 * import * as progress from '@okikio/telemetry/progress';
 * const saved = new Map<string, number>();
 * const sink = progress.latest({ bytesPerRun: 4096, async write(key, snapshot) { saved.set(key.run, snapshot.done); } });
 * const ctx = { id: 'crawl-1', instrument: instrument.create({ reporter: sink }) };
 * progress.report(ctx, { done: 3, total: 10 });
 * await ctx.instrument.flush();
 * await sink.flush();
 * console.log(saved.get('crawl-1'));
 * ```
 *
 * @module
 */
import { get } from '../instrument.ts';
import { REPORT_EVENT } from './latest.ts';
import type { ProgressContextType, ProgressValueType } from './types.ts';

/**
 * Report progress of the current operation. Sends one `progress.report` event; never throws on a full sink.
 *
 * @throws {RangeError} When `done` or `total` is negative or not finite, or `done` is above `total`.
 */
export function report(ctx: ProgressContextType, value: ProgressValueType): void {
	const { done, total } = value;
	if (!Number.isFinite(done) || done < 0) throw new RangeError('Progress done must be a finite number from 0.');
	if (total !== undefined && (!Number.isFinite(total) || total < done)) {
		throw new RangeError('Progress total must be a finite number not below done.');
	}
	get(ctx).notice(REPORT_EVENT, {
		run: value.key?.run ?? ctx.id,
		job: value.key?.job,
		done,
		total,
		stage: value.stage,
		detail: value.detail,
	}, 'debug');
}

export { stage } from './stage.ts';
export { latest, REPORT_EVENT } from './latest.ts';
export type { LatestSinkType } from './latest.ts';
export type {
	LatestOptionsType,
	ProgressContextType,
	ProgressKeyType,
	ProgressValueType,
	SnapshotType,
	StageAttributesType,
	StageType,
} from './types.ts';
export type { Attributes, Instrument } from '../instrument.ts';
export type { Value as JsonValue } from '@okikio/collection/record/json';
