/**
 * Run one claimed activity attempt for `serve()`, and record its result or its failure.
 *
 * @module
 */
import * as codec from '@okikio/schema/codec';
import * as effects from '@okikio/capability/effect';
import type { EffectEmitter, EffectEncoded } from '@okikio/capability/effect';
import type { Value as JsonValue } from '@okikio/collection/record/json';
import * as telemetry from '@okikio/telemetry/instrument';
import { event } from '@okikio/telemetry';
import * as progress from '@okikio/telemetry/progress';
import * as context from '@okikio/context';
import * as failures from '@okikio/result/failure';
import { address, decode, encode, ExecutionError, fingerprint, identity } from './execution.ts';
import type { JobType, OutcomeType } from './execution.ts';
import { CancelledError, FaultError } from './errors.ts';
import { type ServeOptions } from './serving.ts';
/**
 * Run one activity and renew its temporary permission until completion, replacement, or deadline.
 * The activity owns validation and cleanup. Keep this worker slot until that cleanup actually finishes.
 * PostgreSQL accepts the result only if this attempt still has permission.
 */
async function attemptWork(
	job: JobType,
	options: ServeOptions,
	capabilities: ReadonlySet<string>,
	policies: ReadonlySet<string>,
	observation: telemetry.Observation,
): Promise<void> {
	if (!policies.has(await fingerprint(job.policy))) {
		await options.store.complete(job, {
			type: 'fault',
			code: 'policy_binding',
			message: 'Accepted policy is not registered in this host.',
		}, 'unknown');
		return;
	}
	const implementation = options.activities.find((entry) =>
		address(identity(entry.definition)) === address(job.definition)
	);
	if (implementation === undefined || job.attempt.requires.some((entry) => !capabilities.has(entry))) {
		await options.store.complete(job, {
			type: 'fault',
			code: 'capability_binding',
			message: 'Required execution binding is unavailable.',
		}, 'unknown');
		return;
	}
	const cancellation = new AbortController();
	await using ctx = context.create({
		id: job.claim.jobId,
		signal: cancellation.signal,
		instrument: telemetry.get(options),
	});
	const deadline = setTimeout(() => cancellation.abort(new ExecutionError('attempt_deadline')), job.attempt.deadlineMs);
	let renewal: Promise<void> | undefined;
	const timer = setInterval(() => {
		if (renewal !== undefined || cancellation.signal.aborted) return;
		renewal = options.store.renew(job.claim).catch((error: unknown) => cancellation.abort(error)).finally(() => {
			renewal = undefined;
		});
	}, job.policy.claims.renewEveryMs);
	let sequence = 0;
	// Progress is telemetry: the trace gets every report, and this sink stores only the newest one per effect.
	const reports = progress.latest({
		bytesPerRun: PROGRESS_BYTES,
		async write(_key, snapshot) {
			await options.store.report!(job.claim, snapshot.detail as unknown as EffectEncoded, ++sequence);
		},
	});
	try {
		const emitter: EffectEmitter = {
			async emit(ctx, occurrence) {
				if (options.progress?.includes(occurrence.definition)) {
					if (options.store.report === undefined) throw new ExecutionError('progress_binding');
					const encoded = await effects.encode(occurrence);
					const counts = counters(encoded.value);
					const key = { run: job.ref.id, job: `${job.claim.jobId}#${encoded.id}` };
					progress.report(ctx, { ...counts, key });
					reports.report(event({
						name: progress.REPORT_EVENT,
						fields: { ...key, ...counts, detail: encoded as unknown as JsonValue },
					}));
				} else {
					if (options.effect === undefined) throw new effects.MissingEffectEmitterError();
					await options.effect.emit(ctx, occurrence);
				}
			},
		};
		const hasOrigin = job.path !== undefined && job.fingerprint !== undefined;
		const value = await implementation.invoke({
			effect: emitter,
			ctx,
			engine: options.engine ?? { kind: 'activity-engine', id: 'workflow.coordinator' },
			resources: options.resources,
			input: decode(job.input),
			jobId: job.claim.jobId,
			location: job.location,
			attempt: job.claim.sequence,
			claim: job.claim,
			origin: !hasOrigin ? undefined : {
				workflowId: job.ref.definition.id,
				workflowVersion: job.ref.definition.version,
				runId: job.ref.id,
				instructionPath: job.path,
				instructionFingerprint: job.fingerprint,
			},
			heartbeat: async () => {
				cancellation.signal.throwIfAborted();
				await options.store.renew(job.claim);
			},
		});
		cancellation.signal.throwIfAborted();
		// Save the newest progress before the result, so a finished job never shows older progress afterwards.
		await reports.flush();
		await options.store.complete(
			job,
			{
				type: 'success',
				value: encode(await codec.write(implementation.definition.result, value), job.policy.limits.resultBytes),
			},
			'permanent',
		);
	} catch (error) {
		observation.fail(error);
		const outcome = await failure(error);
		const known = outcome.type === 'failure'
			? job.policy.failures.find((entry) => entry.definition === outcome.id)?.disposition
			: undefined;
		try {
			let disposition: 'transient' | 'permanent' | 'unknown';
			if (known !== undefined) disposition = known;
			else if (error instanceof ExecutionError && error.code === 'engine_lost') {
				disposition = job.attempt.recovery === 'retry' ? 'transient' : 'unknown';
			} else {
				disposition = options.classify?.(error) ?? 'permanent';
			}
			await options.store.complete(job, outcome, disposition);
		} catch (rejected) {
			if (!(rejected instanceof ExecutionError && rejected.code === 'stale_claim')) throw rejected;
		}
	} finally {
		clearTimeout(deadline);
		clearInterval(timer);
		await reports.flush();
		await renewal;
	}
}

/** Largest UTF-8 size of the stored progress snapshots of one attempt. One effect value is at most 64 KiB. */
const PROGRESS_BYTES = 1_048_576;

/** Read the counters of a progress value. A value without counts reports zero done. */
function counters(value: unknown): { readonly done: number; readonly total?: number } {
	if (typeof value !== 'object' || value === null) return { done: 0 };
	const { completed, total } = value as Record<string, unknown>;
	const validCount = typeof completed === 'number' && Number.isFinite(completed) && completed >= 0;
	const done = validCount ? completed : 0;
	if (typeof total !== 'number' || !Number.isFinite(total) || total < done) return { done };
	return { done, total };
}
/** Persist declared failure data and a bounded safe message; diagnostic causes remain local. */
export async function failure(reason: unknown): Promise<OutcomeType> {
	if (reason instanceof CancelledError) return { type: 'cancelled', reason: reason.message };
	if (reason instanceof FaultError) {
		const fault = reason.fault;
		if (fault !== null && typeof fault === 'object' && 'type' in fault && fault.type === 'fault') {
			return fault as Extract<OutcomeType, { type: 'fault' }>;
		}
		reason = fault;
	}
	if (failures.isOccurrence(reason)) {
		const encoded = await failures.encode(reason);
		const data = encode(encoded.data, 65_536);
		return {
			type: 'failure',
			id: encoded.id,
			data: data.kind === 'value' ? data.value : null,
			message: encoded.message.slice(0, 2048),
		};
	}
	return {
		type: 'fault',
		code: reason instanceof ExecutionError ? reason.code : 'activity_fault',
		message: reason instanceof Error ? reason.message.slice(0, 2048) : 'Activity failed.',
	};
}
/** A replacement has a distinct span and attempt identity while retaining the original trace and job. */
export async function attempt(
	job: JobType,
	options: ServeOptions,
	capabilities: ReadonlySet<string>,
	policies: ReadonlySet<string>,
): Promise<void> {
	const instrument = telemetry.get(options);
	await instrument.span('workflow.attempt', {
		run_id: job.ref.id,
		job_id: job.claim.jobId,
		attempt: job.claim.sequence,
		definition: job.definition.id,
	}, async (observation) => {
		if (job.claim.sequence > 1) {
			instrument.notice('workflow.attempt.retried', {
				run_id: job.ref.id,
				job_id: job.claim.jobId,
				attempt: job.claim.sequence,
			});
		}
		await attemptWork(job, options, capabilities, policies, observation);
	}, job.trace);
}
