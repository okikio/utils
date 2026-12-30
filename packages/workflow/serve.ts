/** Run saved jobs in this worker. PostgreSQL keeps progress when the worker stops. @module */

import { adapt } from './engines.ts';

import { empty } from '@okikio/capability/resource';
import { ProgressEffect } from '@okikio/task';

import * as telemetry from '@okikio/telemetry/instrument';

import { elapsed } from '@okikio/duration';
import { temporal } from '@okikio/duration/temporal';

import { observe, pause } from './client.ts';
import { wake } from './wake.ts';
import { claim, type ClaimSourceType, due, type SlotType } from './serve/claims.ts';
import { loop, MaximumScanErrors } from './serve/loop.ts';
import { recovery } from './serve/recovery.ts';
import { renewal } from './serve/renewal.ts';

import { address, ExecutionError, fingerprint, identity, PolicySchema } from './execution.ts';
import type { JobType, LocalActivity, PolicyType } from './execution.ts';

import type { ServeInput, Serving } from './serving.ts';
import { attempt } from './attempt.ts';
import { LiveRuns } from './replay/live.ts';
import { advance } from './advance.ts';
export type { ServeInput, ServeOptions, Serving } from './serving.ts';

/**
 * Start a worker with the handlers it runs. Omit unused handler lists and resources.
 * Each kind of work gets one slot unless capacity is supplied. A local handler
 * with an unbound resource fails registration before the worker can claim a job.
 *
 * Registration supplies implementations and the resources they may borrow; it does
 * not let the worker invent a missing definition version. The store grants temporary
 * claims before execution. Renewal keeps those claims live, and shutdown stops new
 * admission before waiting for active code and cleanup.
 *
 * The application owns process signals, logging configuration, the supplied store
 * and its database pool. This operation does not install or close those owners.
 */
export async function serve(input: ServeInput): Promise<Serving> {
	const localActivities = input.activities ?? [];
	const engines = (input.engines ?? []).map(adapt);
	const remote = new Map(
		engines.flatMap((entry) => entry.activities.map((implementation) => [implementation.definition, entry] as const)),
	);
	const options = {
		...input,
		engine: input.engine ?? { kind: 'activity-engine' as const, id: 'workflow.coordinator' },
		activities: [...localActivities, ...engines.flatMap((entry) => entry.activities)],
		progress: [...new Set([ProgressEffect, ...(input.progress ?? [])])],
		workflows: [...(input.workflows ?? [])],
		resources: input.resources ?? empty(),
		policies: input.policies.map((entry) => PolicySchema.parse(entry)),
		capacity: input.capacity === undefined
			? { activities: 1, activations: 1, finalizers: 1, control: 1 }
			: { ...input.capacity },
		capabilities: [...(input.capabilities ?? [])],
	};
	const policies = new Set(await Promise.all(options.policies.map((entry) => fingerprint(entry))));
	const policyHashes = [...policies];
	for (const amount of Object.values(options.capacity)) {
		if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1024) {
			throw new RangeError('Host capacity must be 1..1024.');
		}
	}
	if (options.capacity.control !== 1) throw new RangeError('This local host uses exactly one control scan loop.');
	if (!options.hostId.trim()) throw new TypeError('hostId is required.');
	const drainTimeout = options.drainTimeoutMs ?? 30_000;
	if (!Number.isSafeInteger(drainTimeout) || drainTimeout < 1 || drainTimeout > 600_000) {
		throw new RangeError('Drain timeout must be 1..600000 ms.');
	}
	const pollInterval = options.pollIntervalMs ?? 1000;
	if (!Number.isSafeInteger(pollInterval) || pollInterval < 1 || pollInterval > 60_000) {
		throw new RangeError('Poll interval must be 1..60000 ms.');
	}
	options.shutdown.throwIfAborted();
	const activities = new Map(options.activities.map((entry) => [address(identity(entry.definition)), entry]));
	const workflows = new Map(options.workflows.map((entry) => [address(identity(entry.definition)), entry]));
	if (activities.size !== options.activities.length || workflows.size !== options.workflows.length) {
		throw new ExecutionError('duplicate_binding');
	}
	for (const entry of options.activities) {
		if (typeof entry.invoke !== 'function') throw new ExecutionError('activity_binding');
		if (
			!remote.has(entry.definition) &&
			!entry.definition.placement.choices.some((choice) => choice.engine.id === options.engine.id)
		) {
			throw new ExecutionError('engine_binding');
		}
		for (const definition of entry.definition.effects) {
			if (!options.progress?.includes(definition) && options.effect === undefined) {
				throw new ExecutionError('effect_binding', `Missing recipient for effect ${definition.id}.`);
			}
		}
		for (const resource of entry.definition.resources) {
			if (!remote.has(entry.definition) && !options.resources.has(resource)) {
				throw new ExecutionError('resource_binding', `Missing resource ${resource.id}.`);
			}
		}
	}
	for (const entry of options.workflows) {
		if (entry.definition.requirements.length > 0 || entry.definition.effects.length > 0) {
			throw new ExecutionError('unsupported_workflow_requirements');
		}
		// Remote code may be absent here. When it is supplied here, keep exact definition binding checks.
		for (const definition of entry.definition.activities) {
			const local = activities.get(address(identity(definition)));
			if (local !== undefined && local.definition !== definition) throw new ExecutionError('activity_binding');
		}
		for (const definition of entry.definition.workflows) {
			const local = workflows.get(address(identity(definition)));
			if (local !== undefined && local.definition !== definition) throw new ExecutionError('workflow_binding');
		}
	}
	const store = options.store;
	// A snapshot alone cannot guarantee that completed answers stay immutable
	// across consecutive claims. The store must promise that contract explicitly.
	const reuse = options.resume !== 'replay' && store.capabilities.includes('workflow.resume');
	const live = reuse ? new LiveRuns(options.capacity.activations) : undefined;
	if (
		options.activities.some((entry) =>
			entry.definition.effects.some((definition) => options.progress.includes(definition))
		) &&
		(store.report === undefined || !store.capabilities.includes('effects.progress'))
	) {
		throw new ExecutionError('progress_binding', 'This store cannot save progress effects.');
	}
	const capabilities = new Set([...store.capabilities, ...(options.capabilities ?? [])]);
	for (const policy of options.policies) {
		for (const entry of [...policy.activities, ...policy.workflows]) {
			// A policy describes the complete run. This worker may supply only one part of that run.
			if (!(entry.definition.kind === 'activity' ? activities : workflows).has(address(entry.definition))) continue;
			if (
				entry.definition.kind === 'activity' &&
				remote.has(activities.get(address(entry.definition))?.definition as LocalActivity['definition']) &&
				entry.requires.some((name) => name === 'postgres.transactions' || name === 'postgres.receipts')
			) {
				throw new ExecutionError(
					'remote_transaction_binding',
					'Store write permission cannot cross a process or thread boundary. Bind a domain write service instead.',
				);
			}
			if (entry.requires.some((capability) => !capabilities.has(capability))) {
				throw new ExecutionError('capability_binding');
			}
		}
		for (const entry of policy.activities) {
			const local = activities.get(address(entry.definition));
			if (local !== undefined) compatible(local, entry, policy);
		}
		for (const entry of policy.finalizers) {
			const local = activities.get(address(entry.activity));
			if (local !== undefined) compatible(local, entry, policy);
		}
	}
	if (options.workflows.length && (!store.park || !store.verify)) {
		throw new ExecutionError(
			'capability_binding',
			'Saved workflow execution requires atomic parking and branch verification.',
		);
	}
	if (
		options.policies.some((policy) => policy.workflows.some((entry) => entry.requires.includes('workflow.cleanup'))) &&
		!store.cleanupScope
	) {
		throw new ExecutionError('capability_binding', 'Durable cleanup requires saved cleanup scopes.');
	}
	await store.check();
	const definitions = [...options.activities, ...options.workflows].map((entry) => identity(entry.definition));
	// Reserve at dispatch, before policy hashing or any other asynchronous preflight.
	// Provider invocation counters start too late to protect this admission decision.
	const admitted = new Map(engines.map((entry) => [entry, 0]));
	// A claim can return only definitions that share one quota. Local activities have no remote quota.
	const providers = [
		{ definitions: localActivities.map((entry) => identity(entry.definition)), room: () => Infinity },
		...engines.map((entry) => ({
			definitions: entry.activities.map((activity) => identity(activity.definition)),
			room: (cleanup: boolean) =>
				entry.binding.capacity - (cleanup ? 0 : entry.binding.reserved ?? 0) - admitted.get(entry)!,
		})),
	].filter((provider) => provider.definitions.length > 0);
	const hostLease = 15_000;
	const host = await store.register(
		options.hostId,
		definitions,
		options.engine.id,
		{
			activations: options.capacity.activations,
			activities: options.capacity.activities + options.capacity.finalizers,
		},
		hostLease,
		{ compute: options.compute, affinity: options.affinity, policyHashes },
	);
	const control = new AbortController();
	const active = new Set<Promise<void>>();
	const joined = Promise.withResolvers<void>();
	void joined.promise.catch(() => {});
	let phase: 'running' | 'draining' | 'closed' = 'running';
	let fault: unknown;
	// Admission health and polling intervals use elapsed host time. Durable
	// claim expiry remains the store's job, independent of wall-clock adjustments.
	let checked = performance.now();
	const changes = wake();
	// Listen before the first scan. A reconnect also requests a fresh scan.
	let unsubscribe: (() => Promise<void>) | undefined;
	try {
		unsubscribe = await store.subscribe?.(changes.notify);
	} catch (error) {
		changes.close();
		try {
			await store.leave(host);
		} catch (cleanupError) {
			throw new AggregateError([error, cleanupError], 'Worker subscription and registration cleanup failed.');
		}
		throw error;
	}
	// A worker shares a scan across its policies. Honor the shortest requested interval.
	let recoverEvery: number | undefined;
	for (const { claims } of options.policies) {
		recoverEvery = Math.min(recoverEvery ?? Infinity, claims.recoverEveryMs);
	}
	let activationCount = 0;
	let activityCount = 0;
	let finalizerCount = 0;
	// A claim can commit while shutdown waits for its reply. Count the acquisition
	// through local launch so close cannot miss work between those two owners.
	let claiming = 0;
	const terminalErrors: unknown[] = [];
	// Each background part reports its own fault and clears it on its next success.
	const faults = new Map<'loop' | 'renewal' | 'recovery', unknown>();
	const current = () => fault ?? faults.values().next().value;
	/** A background part gave up: stop claiming, drain and report the error from close(). */
	const fail = (error: unknown) => {
		if (control.signal.aborted) return;
		fault = error;
		terminalErrors.push(error);
		phase = 'draining';
		stop();
	};
	// Own the entire attempt, including asynchronous preflight and cleanup. A
	// resolved business result alone must not release this admission slot.
	const launch = (work: Promise<void>, kind: SlotType) => {
		if (kind === 'activity') activityCount++;
		else if (kind === 'finalizer') finalizerCount++;
		else activationCount++;
		const owned = work.catch((error: unknown) => {
			fault = error;
		}).finally(() => {
			active.delete(owned);
			changes.notify();
			if (kind === 'activity') activityCount--;
			else if (kind === 'finalizer') finalizerCount--;
			else activationCount--;
		});
		active.add(owned);
	};
	/** One coordinator owns admission and releases the provider slot only after the whole attempt settles. */
	const launchJob = (job: JobType, kind: 'activity' | 'finalizer') => {
		const implementation = activities.get(address(job.definition));
		const provider = implementation === undefined ? undefined : remote.get(implementation.definition);
		if (provider !== undefined) admitted.set(provider, admitted.get(provider)! + 1);
		launch(
			attempt(job, options, capabilities, policies).finally(() => {
				if (provider !== undefined) admitted.set(provider, admitted.get(provider)! - 1);
			}),
			kind,
		);
	};
	const workflowIdentities = options.workflows.map((entry) => identity(entry.definition));
	const source: ClaimSourceType = {
		policyHashes,
		store,
		host,
		capacity: options.capacity,
		workflows: workflowIdentities,
		providers,
		next: { activity: 0, finalizer: 0 },
		active: (slot) => {
			if (slot === 'activity') return activityCount;
			if (slot === 'finalizer') return finalizerCount;
			return activationCount;
		},
		running: () => phase === 'running',
		startActivation: (activation) =>
			launch(advance(activation, workflows, capabilities, policies, store, telemetry.get(options), live), 'activation'),
		startJob: launchJob,
	};
	const renewing = renewal({
		renew: () => store.renewHost(host, hostLease),
		signal: control.signal,
		succeeded: () => faults.delete('renewal'),
		failed: (error, consecutive) => {
			faults.set('renewal', error);
			if (consecutive >= MaximumScanErrors) fail(error);
		},
	});
	// The first scan always recovers expired claims, even just after host startup.
	const recovering = recovery({
		recover: (limit) => store.recover(limit),
		everyMs: recoverEvery,
		idleMs: Math.max(recoverEvery ?? 60_000, pollInterval),
		signal: control.signal,
		// Recovered rows send their own store notices when notifications are on. Waking the loop after every
		// scan would turn an idle worker's recovery interval into a busy claim loop.
		recovered: () => faults.delete('recovery'),
		failed: (error, consecutive) => {
			faults.set('recovery', error);
			if (consecutive >= MaximumScanErrors) fail(error);
		},
	});
	/** The claim loop; renewal and recovery run beside it until the worker closes. */
	const scanning = loop({
		changes,
		signal: control.signal,
		pollIntervalMs: pollInterval,
		async claim() {
			if (phase !== 'running') return { rescan: false, busy: false };
			claiming++;
			try {
				return await claim(source);
			} finally {
				claiming--;
				if (phase !== 'running') changes.notify();
			}
		},
		due: () => due(source),
		recoveryDelay: () => {
			recovering.kick();
			return recovering.delay();
		},
		succeeded() {
			checked = performance.now();
			faults.delete('loop');
		},
		failed: (error) => {
			faults.set('loop', error);
		},
	}).catch(fail);
	const background = Promise.all([scanning, renewing, recovering.done]);
	let closing: Promise<void> | undefined;
	/** Continue registration renewal while draining; borrowed resources cannot be closed before this join. */
	const close = (): Promise<void> => {
		if (closing !== undefined) return closing;
		phase = 'draining';
		changes.notify();
		closing = (async () => {
			while (claiming > 0 || active.size > 0) await changes.wait(changes.version, 1000, control.signal);
			control.abort();
			await background;
			try {
				await unsubscribe?.();
			} catch (error) {
				terminalErrors.push(error);
			}
			changes.close();
			try {
				await live?.[Symbol.asyncDispose]();
			} catch (error) {
				terminalErrors.push(error);
			}
			try {
				await store.leave(host);
			} catch (error) {
				terminalErrors.push(error);
			}
			phase = 'closed';
			options.shutdown.removeEventListener('abort', stop);
			if (terminalErrors.length === 1) throw terminalErrors[0];
			if (terminalErrors.length > 1) throw new AggregateError(terminalErrors, 'Worker shutdown failed.');
		})();
		// Every entry point shares the same result, including direct drain/disposal
		// and automatic closure after the scan loop exhausts its retry budget.
		void closing.then(joined.resolve, (error: unknown) => {
			fault = error;
			joined.reject(error);
		});
		return closing;
	};
	const stop = () => {
		void close();
	};
	options.shutdown.addEventListener('abort', stop, { once: true });
	if (options.shutdown.aborted) stop();
	return Object.freeze({
		state: () =>
			Object.freeze({
				phase,
				active: active.size,
				pendingClaims: claiming,
				slots: Object.freeze({
					activations: Object.freeze({ active: activationCount, capacity: options.capacity.activations }),
					activities: Object.freeze({ active: activityCount, capacity: options.capacity.activities }),
					finalizers: Object.freeze({ active: finalizerCount, capacity: options.capacity.finalizers }),
				}),
				engines: Object.freeze(engines.map((entry) =>
					Object.freeze({
						id: entry.binding.engine.id,
						active: admitted.get(entry)!,
						capacity: entry.binding.capacity,
						reserved: entry.binding.reserved ?? 0,
					})
				)),
				...(current() === undefined ? {} : { fault: current() }),
			}),
		closed: joined.promise,
		/**
		 * Check that the claim loop is progressing and storage can renew this host. Readiness reports
		 * admission capability, not completion of queued work.
		 */
		async check({ signal }: { readonly signal: AbortSignal }) {
			const reasons: string[] = [];
			if (phase !== 'running') reasons.push(phase);
			if (performance.now() - checked > Math.max(hostLease / 2, pollInterval * 2)) reasons.push('scan_stalled');
			if (current() !== undefined) reasons.push('loop_fault');
			try {
				signal.throwIfAborted();
				await observe(
					(async () => {
						await store.check(signal);
						signal.throwIfAborted();
						await store.renewHost(host, hostLease);
					})(),
					signal,
				);
				signal.throwIfAborted();
			} catch {
				reasons.push('authority_unavailable');
			}
			return Object.freeze({
				ready: reasons.length === 0,
				phase,
				reasons,
				checkedAt: temporal.Now.instant().toString({ smallestUnit: 'millisecond' }),
			});
		},
		async drain() {
			const timer = new AbortController();
			try {
				await Promise.race([
					close(),
					pause(drainTimeout, timer.signal).then(() => {
						throw new ExecutionError('drain_timeout');
					}),
				]);
			} finally {
				timer.abort();
			}
		},
		async [Symbol.asyncDispose]() {
			await close();
		},
	});
}

/**

 * Static activity resilience must describe the same persisted attempt policy; unsupported owners

 * cannot be ignored.

 */
function compatible(
	implementation: LocalActivity,
	rules: Pick<JobType['attempt'], 'maxAttempts' | 'deadlineMs' | 'retry' | 'delay'>,
	policy: PolicyType,
): void {
	for (const declaration of implementation.definition.resilience) {
		let matches = false;
		if (declaration.type === 'timeout') matches = elapsed(declaration.duration) === rules.deadlineMs;
		if (declaration.type === 'retry') {
			const transient = policy.failures.filter((entry) => entry.disposition === 'transient').map((entry) =>
				entry.definition
			).toSorted();
			matches = rules.retry === 'transient' && declaration.maximumAttempts === rules.maxAttempts &&
				elapsed(declaration.initialDelay) === rules.delay.initialMs &&
				elapsed(declaration.maximumDelay) === rules.delay.maximumMs && declaration.multiplier === 2 &&
				!declaration.jitter && (declaration.retryOn === undefined ||
					JSON.stringify([...declaration.retryOn].toSorted()) === JSON.stringify(transient));
		}
		if (!matches) {
			throw new ExecutionError(
				'resilience_binding',
				`Incompatible ${declaration.type} declaration on ${implementation.definition.id}.`,
			);
		}
	}
}
