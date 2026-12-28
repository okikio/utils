import * as codec from '@okikio/schema/codec';
import * as context from '@okikio/context';
import * as failures from '@okikio/result/failure';
import * as faultCore from '@okikio/result/fault';
import * as record from '@okikio/collection/record';
import { type TimeoutPolicy } from '@okikio/capability/resilience';
import { freeze as freezeAffinity } from './affinity.ts';
import * as assert from './assert.ts';
import * as compute from './compute.ts';
import * as placement from './placement.ts';
import * as dispatch from './dispatch.ts';
import * as durable from './durable.ts';
import type {
	ActivityAttemptControl,
	ActivityAttemptResultType,
	ActivityAttemptType,
	ActivityClaimType,
	ActivityDispatch,
	ActivityJobResultType,
	ActivityReference,
	EngineProvider,
	EngineRegistration,
	EngineRegistrationOptions,
	ExecutorLeaseType,
	ExecutorOptions,
} from './types.ts';
import {
	assertEngine,
	declaredFailure,
	delay,
	milliseconds,
	normalizeProvider,
	retryFailure,
	retryFault,
	storedFailure,
} from './provider-options.ts';

/** Live provider behavior captured once for one executor generation. */
interface ProviderRuntime {
	readonly activities: readonly ActivityReference[];
	readonly run: EngineProvider['run'];
	readonly cancel?: NonNullable<EngineProvider['cancel']>;
	readonly dispose?: () => void | Promise<void>;
}
/**
 * Start an activity executor that can run independently from a Scheduler.
 *
 * The executor compiles live provider behavior in its own host, advertises only
 * serializable capabilities to dispatch storage, and claims no more than its
 * registered capacity.
 */
export async function executor(options: ExecutorOptions): Promise<EngineRegistration> {
	const runtime = new ExecutorRuntime(options);
	await runtime.open();
	return runtime.registration;
}
/** Runtime owner for one executor generation and its active activity attempts. */
class ExecutorRuntime {
	readonly #dispatch: ActivityDispatch;
	readonly #engine: EngineRegistrationOptions['engine'];
	readonly #provider: ProviderRuntime;
	readonly #hostId: string;
	readonly #affinity: EngineRegistrationOptions['affinity'];
	readonly #compute: EngineRegistrationOptions['compute'];
	readonly #protocolVersion: number;
	readonly #disposeProvider: boolean;
	readonly #claimDuration: Temporal.Duration;
	readonly #registrationDuration: Temporal.Duration;
	/** Owns active attempts and stays live while a graceful drain stops further claims. */
	readonly #control: context.Owned;
	/** Closing the admission child interrupts a blocked claim without cancelling running attempts. */
	readonly #claimCtx: context.Owned;
	/** Local capacity stays reserved until each claim's run path settles. */
	readonly #active = new Set<Promise<void>>();
	/** Cancellation hooks can outlive fenced attempts; disposal still joins these hooks. */
	readonly #cancellations = new Set<Promise<void>>();
	/** Preserve rejected hooks even after their promises leave the active cancellation set. */
	readonly #cancellationFailures: unknown[] = [];
	readonly #registration: EngineRegistration;
	#lease: ExecutorLeaseType | undefined;
	#capacity: number;
	#draining = false;
	#closed = false;
	#loop: Promise<void> | undefined;
	/** Renews registration authority while live; disposal clears the interval before leaving dispatch. */
	#renewal: ReturnType<typeof setInterval> | undefined;
	/** An unexpected admission or renewal error remains visible through joined shutdown. */
	#fault: unknown;

	constructor(options: ExecutorOptions) {
		record.assert(options, 'executor options');
		assertEngine(options.engine);
		assert.id(options.hostId, 'executor host');
		this.#dispatch = options.dispatch;
		this.#engine = options.engine;
		this.#provider = normalizeProvider(options.provider, options.disposeProvider ?? false);
		this.#hostId = options.hostId;
		this.#capacity = assert.positive(options.capacity ?? 1, 'executor capacity');
		this.#affinity = options.affinity === undefined ? undefined : freezeAffinity(options.affinity, 'executor affinity');
		this.#compute = options.compute === undefined ? undefined : compute.freeze(options.compute);
		this.#protocolVersion = assert.positive(options.protocolVersion ?? 1, 'executor protocolVersion');
		this.#disposeProvider = options.disposeProvider ?? false;
		this.#claimDuration = assert.duration(options.claimDuration ?? { seconds: 45 }, 'activity claim duration');
		this.#registrationDuration = assert.duration(options.lease ?? { seconds: 30 }, 'executor lease duration');
		this.#control = options.ctx === undefined
			? context.create({ id: `executor:${options.engine.id}:${options.hostId}` })
			: context.child(options.ctx, { id: `executor:${options.engine.id}:${options.hostId}` });
		this.#claimCtx = context.child(this.#control, { id: `${this.#control.id}:claims` });
		// deno-lint-ignore no-this-alias -- Accessors expose current registration state rather than a startup snapshot.
		const owner = this;
		this.#registration = Object.freeze(
			{
				get id() {
					return owner.#requiredLease().id;
				},
				get engine() {
					return owner.#engine;
				},
				get hostId() {
					return owner.#hostId;
				},
				get generation() {
					return owner.#requiredLease().generation;
				},
				get protocolVersion() {
					return owner.#protocolVersion;
				},
				get affinity() {
					return owner.#affinity;
				},
				get compute() {
					return owner.#compute;
				},
				get activities() {
					return owner.#provider.activities;
				},
				get capacity() {
					return Object.freeze({
						maximum: owner.#capacity,
						active: owner.#active.size,
						available: Math.max(0, owner.#capacity - owner.#active.size),
					});
				},
				get leaseUntil() {
					return owner.#requiredLease().expiresAt;
				},
				get draining() {
					return owner.#draining || owner.#closed;
				},
				renew: (duration) => owner.#renewExecutor(duration),
				resize: (capacity) => owner.#resize(capacity),
				drain: () => owner.#drain(),
				[Symbol.asyncDispose]: () => owner.#close(),
			} satisfies EngineRegistration,
		);
	}

	get registration(): EngineRegistration {
		return this.#registration;
	}

	/** Join dispatch before starting renewal and claiming; the registration exposes this same live generation. */
	async open(): Promise<void> {
		this.#lease = await this.#dispatch.join(this.#control, {
			engineId: this.#engine.id,
			hostId: this.#hostId,
			activities: Object.freeze(this.#provider.activities.map((activity) =>
				Object.freeze({
					id: activity.id,
					version: activity.version,
				})
			)),
			capacity: this.#capacity,
			...(this.#affinity === undefined ? {} : { affinity: this.#affinity }),
			...(this.#compute === undefined ? {} : { compute: this.#compute }),
			protocolVersion: this.#protocolVersion,
			duration: this.#registrationDuration,
		});
		this.#renewal = setInterval(
			() => void this.#renewLease(),
			Math.max(1, Math.floor(milliseconds(this.#registrationDuration) / 3)),
		);
		this.#loop = this.#serve();
	}

	/** Claim only local free slots; retain each attempt in the active set until its run path settles. */
	async #serve(): Promise<void> {
		try {
			while (!this.#draining && !this.#claimCtx.signal.aborted) {
				if (this.#active.size >= this.#capacity) {
					await Promise.race(this.#active);
					continue;
				}
				const claims = await this.#dispatch.claim(this.#claimCtx, this.#requiredLease(), {
					limit: this.#capacity - this.#active.size,
					duration: this.#claimDuration,
					wait: true,
				});
				for (const claim of claims) {
					const running: Promise<void> = this.#run(claim).finally(() => this.#active.delete(running));
					this.#active.add(running);
				}
			}
		} catch (error) {
			if (
				!this.#claimCtx.signal.aborted &&
				!(error instanceof dispatch.StaleExecutorError) &&
				!(error instanceof dispatch.DispatchClosedError)
			) {
				this.#fault = error;
				context.cancel(this.#control, error);
			}
		}
	}

	/** Run one claim while watching storage authority. A fenced provider loses its slot; only a still-live claim may publish. */
	async #run(initial: ActivityClaimType): Promise<void> {
		let claim = initial;
		const activity = this.#provider.activities.find((candidate) =>
			candidate.id === claim.value.activityId && candidate.version === claim.value.activityVersion
		);
		if (activity === undefined) {
			await this.#commit(
				claim,
				Object.freeze({
					type: 'fault',
					fault: durable.value(
						faultCore.encode(
							new Error(
								`Executor cannot resolve activity ${
									JSON.stringify(`${claim.value.activityId}@${claim.value.activityVersion}`)
								}.`,
							),
						),
						'activity fault',
					),
				}),
			);
			return;
		}

		await using restored = context.restore(claim.value.context, {
			signal: this.#control.signal,
			clock: this.#control.clock,
		});
		const timeout = activity.resilience.find((entry): entry is TimeoutPolicy => entry.type === 'timeout');
		const deadline = timeout === undefined ? undefined : this.#control.clock.now().add(timeout.duration);
		await using attemptCtx = context.child(restored, {
			id: `${claim.itemId}:attempt:${claim.attempt}`,
			...(deadline === undefined ? {} : { deadline }),
		});
		const attempt = this.#attempt(claim, attemptCtx);
		let renewal = Promise.resolve();
		const control = Object.freeze(
			{
				heartbeat: async () => {
					context.check(attemptCtx);
					renewal = renewal.then(async () => {
						claim = await this.#dispatch.renew(this.#control, claim, this.#claimDuration);
					});
					await renewal;
				},
			} satisfies ActivityAttemptControl,
		);
		const cancel = (): void => {
			this.#cancelProvider(attempt, attemptCtx.signal.reason);
		};
		attemptCtx.signal.addEventListener('abort', cancel, { once: true });
		if (attemptCtx.signal.aborted) cancel();

		const provider = this.#provider.run(attemptCtx, attempt, control)
			.catch((error): ActivityAttemptResultType => Object.freeze({ type: 'fault', fault: error }));
		const watchCtx = context.child(this.#control, { id: `${claim.id}:watch` });
		const settled = await Promise.race([
			provider.then((result) => Object.freeze({ type: 'result' as const, result })),
			this.#dispatch.watch(watchCtx, claim).then((state) => Object.freeze({ type: 'state' as const, state })),
		]);
		if (settled.type === 'state') {
			context.cancel(attemptCtx, new context.ContextCancelledError(`Activity attempt ${settled.state}.`));
			attemptCtx.signal.removeEventListener('abort', cancel);
			await watchCtx[Symbol.asyncDispose]();
			// Dispatch already fenced this claim. Do not let an uncooperative provider
			// consume this executor's capacity after another host can recover the item.
			return;
		}
		const result = settled.result;
		attemptCtx.signal.removeEventListener('abort', cancel);
		await watchCtx[Symbol.asyncDispose]();

		try {
			await renewal;
			if (result.type === 'success') {
				try {
					const value = await codec.write(activity.result, result.value);
					await this.#commit(claim, Object.freeze({ type: 'success', value: durable.value(value, 'activity result') }));
				} catch (error) {
					if (retryFault(activity, claim.attempt)) {
						await this.#dispatch.retry(this.#control, claim, { delay: delay(activity, claim.attempt, claim.itemId) });
					} else {
						await this.#commit(
							claim,
							Object.freeze({ type: 'fault', fault: durable.value(faultCore.encode(error), 'activity fault') }),
						);
					}
				}
				return;
			}
			if (result.type === 'failure' && declaredFailure(activity, result.failure)) {
				if (retryFailure(activity, result.failure, claim.attempt)) {
					await this.#dispatch.retry(this.#control, claim, { delay: delay(activity, claim.attempt, claim.itemId) });
					return;
				}
				const encoded = await failures.encode(result.failure);
				await this.#commit(claim, Object.freeze({ type: 'failure', failure: storedFailure(encoded) }));
				return;
			}
			if (result.type === 'cancelled') {
				await this.#commit(
					claim,
					Object.freeze({
						type: 'cancelled',
						reason: durable.value(faultCore.encode(result.reason), 'activity cancellation'),
					}),
				);
				return;
			}
			if (retryFault(activity, claim.attempt)) {
				await this.#dispatch.retry(this.#control, claim, { delay: delay(activity, claim.attempt, claim.itemId) });
				return;
			}
			let reason: unknown;
			if (result.type === 'failure') {
				reason = new TypeError(`Activity ${JSON.stringify(activity.id)} returned an undeclared failure.`);
			} else {
				reason = result.type === 'lost' ? result.reason : result.fault;
			}
			await this.#commit(
				claim,
				Object.freeze({ type: 'fault', fault: durable.value(faultCore.encode(reason), 'activity fault') }),
			);
		} catch (error) {
			if (!(error instanceof dispatch.StaleActivityClaimError) && !(error instanceof dispatch.StaleExecutorError)) {
				throw error;
			}
		}
	}

	/** Project the exact saved origin and current executor generation into the provider request. */
	#attempt(claim: ActivityClaimType, ctx: context.Context): ActivityAttemptType {
		const lease = this.#requiredLease();
		return Object.freeze({
			jobId: claim.itemId,
			...(claim.value.location === undefined
				? {}
				: { location: placement.StoredSelectionSchema.parse(claim.value.location) }),
			attempt: claim.attempt,
			claimId: claim.id,
			activityId: claim.value.activityId,
			activityVersion: claim.value.activityVersion,
			engineId: lease.engineId,
			registrationId: lease.id,
			hostId: lease.hostId,
			generation: lease.generation,
			origin: claim.value.origin,
			context: context.snapshot(ctx),
			input: claim.value.input,
			admitted: true,
		});
	}

	/**
	 * Retain cancellation-hook work separately from fenced provider execution.
	 * A stale run may stop consuming capacity before it cooperates, but executor
	 * disposal still joins its own hook and reports any cleanup rejection.
	 */
	#cancelProvider(attempt: ActivityAttemptType, reason: unknown): void {
		if (this.#provider.cancel === undefined) return;
		try {
			const cancellation: Promise<void> = Promise.resolve(this.#provider.cancel(attempt, reason)).then(
				undefined,
				(failure: unknown) => {
					this.#cancellationFailures.push(failure);
				},
			).finally(() => {
				this.#cancellations.delete(cancellation);
			});
			this.#cancellations.add(cancellation);
		} catch (failure) {
			this.#cancellationFailures.push(failure);
		}
	}

	/** Let dispatch validate live claim authority before accepting the encoded result. */
	async #commit(claim: ActivityClaimType, result: ActivityJobResultType): Promise<void> {
		await this.#dispatch.complete(this.#control, claim, result);
	}

	/** Stop claiming and cancel active contexts if this registration can no longer renew. */
	async #renewLease(): Promise<void> {
		if (this.#closed || this.#draining || this.#lease === undefined) return;
		try {
			this.#lease = await this.#dispatch.renewExecutor(this.#control, this.#lease, this.#registrationDuration);
		} catch (error) {
			if (!(error instanceof dispatch.StaleExecutorError) && !(error instanceof dispatch.DispatchClosedError)) {
				this.#fault = error;
			}
			this.#draining = true;
			context.cancel(this.#control, error);
		}
	}

	/** Explicit renewal still passes through dispatch fencing; it cannot revive a replaced registration. */
	async #renewExecutor(duration: Temporal.Duration | Temporal.DurationLike | string): Promise<void> {
		this.#lease = await this.#dispatch.renewExecutor(this.#control, this.#requiredLease(), duration);
	}

	/** Change the claim budget; already running attempts keep their slots until they settle. */
	async #resize(capacity: number): Promise<void> {
		this.#capacity = assert.positive(capacity, 'executor capacity');
		this.#lease = await this.#dispatch.resize(this.#control, this.#requiredLease(), capacity);
	}

	/** Stop the blocking claim wait, mark dispatch draining, then join already admitted attempts. */
	async #drain(): Promise<void> {
		if (this.#draining) {
			await Promise.allSettled([...this.#active]);
			return;
		}
		this.#draining = true;
		await this.#claimCtx[Symbol.asyncDispose]();
		await this.#loop;
		await this.#dispatch.drain(this.#control, this.#requiredLease());
		await Promise.all([...this.#active]);
	}

	/** Drain before leaving dispatch and disposing an owned provider; preserve cancellation-hook and renewal failures. */
	async #close(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		if (this.#renewal !== undefined) clearInterval(this.#renewal);
		const errors: unknown[] = [];
		try {
			await this.#drain();
		} catch (error) {
			if (!(error instanceof dispatch.StaleExecutorError) && !(error instanceof dispatch.DispatchClosedError)) {
				errors.push(error);
			}
		}
		try {
			await this.#dispatch.leave(this.#control, this.#requiredLease());
		} catch (error) {
			if (!(error instanceof dispatch.StaleExecutorError) && !(error instanceof dispatch.DispatchClosedError)) {
				errors.push(error);
			}
		}
		await Promise.all(this.#cancellations);
		errors.push(...this.#cancellationFailures);
		if (this.#disposeProvider) {
			try {
				await this.#provider.dispose?.();
			} catch (error) {
				errors.push(error);
			}
		}
		await this.#control[Symbol.asyncDispose]();
		if (this.#fault !== undefined) errors.push(this.#fault);
		if (errors.length > 0) throw new AggregateError(errors, 'Executor shutdown failed.');
	}

	/** Refuse registration-dependent operations until dispatch has granted the initial lease. */
	#requiredLease(): ExecutorLeaseType {
		if (this.#lease === undefined) throw new Error('Executor has not joined activity dispatch.');
		return this.#lease;
	}
}
export { type ProviderRuntime };
