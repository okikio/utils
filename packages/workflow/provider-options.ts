import { temporal } from '@okikio/duration/temporal';
import * as failures from '@okikio/result/failure';
import { retryDelay, type RetryPolicy } from '@okikio/capability/resilience';
import * as assert from './assert.ts';
import * as durable from './durable.ts';
import * as retry from './retry.ts';
import type {
	ActivityReference,
	EngineProvider,
	EngineRegistrationOptions,
	HistoryFailureOccurrenceType,
} from './types.ts';
import { type ProviderRuntime } from './executor-core.ts';

/** Return the activity retry policy when exactly one was compiled. */
function retryPolicy(
	input: readonly import('@okikio/capability/resilience').ResiliencePolicy[],
): RetryPolicy | undefined {
	return input.find((entry): entry is RetryPolicy => entry.type === 'retry');
}
/** Determine whether an unexpected provider result can create another attempt. */
function retryFault(activity: ActivityReference, attempt: number): boolean {
	const retry = retryPolicy(activity.resilience);
	return retry !== undefined && attempt < retry.maximumAttempts;
}
/** Determine whether one expected failure identity is explicitly retryable. */
function retryFailure(activity: ActivityReference, value: unknown, attempt: number): boolean {
	const policy = retryPolicy(activity.resilience);
	if (policy === undefined || attempt >= policy.maximumAttempts) return false;
	const id = failureId(value);
	return id !== undefined && policy.retryOn?.includes(id) === true;
}
/** Compute deterministic retry timing from activity policy and stable item identity. */
function delay(activity: ActivityReference, failedAttempt: number, seed: string): Temporal.Duration {
	const policy = retryPolicy(activity.resilience);
	if (policy === undefined) return temporal.Duration.from('PT0S');
	return retryDelay(
		policy,
		failedAttempt,
		policy.jitter ? { jitter: retry.unit(`${seed}:${failedAttempt}`) } : undefined,
	);
}
/** Extract an expected-failure identity without importing an activity implementation package. */
function failureId(value: unknown): string | undefined {
	if (typeof value !== 'object' || value === null) return undefined;
	const direct = (value as { readonly id?: unknown }).id;
	if (typeof direct === 'string') return direct;
	const definition = (value as { readonly definition?: { readonly id?: unknown } }).definition;
	return typeof definition?.id === 'string' ? definition.id : undefined;
}
/** Return whether one provider failure belongs to the exact activity contract. */
function declaredFailure(activity: ActivityReference, value: unknown): value is failures.Occurrence {
	return failures.isOccurrence(value) && activity.failures.includes(value.definition);
}
/** Validate one encoded failure before it enters activity dispatch storage. */
function storedFailure(value: failures.Encoded): HistoryFailureOccurrenceType {
	return Object.freeze({
		id: value.id,
		data: durable.snapshot(value.data, 'activity failure data'),
		message: value.message,
	});
}
/** Capture provider behavior without invoking accessors or retaining mutable metadata. */
function normalizeProvider(provider: EngineProvider, disposeProvider: boolean): ProviderRuntime {
	if (typeof provider !== 'object' || provider === null) throw new TypeError('Engine provider must be an object.');
	const activities = snapshotActivities(dataProperty(provider, 'activities', 'Engine provider activities'));
	const run = methodProperty<EngineProvider['run']>(provider, 'run', 'Engine provider run');
	const cancel = optionalMethodProperty<NonNullable<EngineProvider['cancel']>>(
		provider,
		'cancel',
		'Engine provider cancel',
	);
	const dispose = disposeProvider ? providerDisposer(provider) : undefined;
	return Object.freeze(
		{
			activities,
			run: (ctx, attempt, control) => run.call(provider, ctx, attempt, control),
			...(cancel === undefined ? {} : { cancel: (attempt, reason) => cancel.call(provider, attempt, reason) }),
			...(dispose === undefined ? {} : { dispose }),
		} satisfies ProviderRuntime,
	);
}
/** Snapshot the provider's advertised activity membership without executing array accessors. */
function snapshotActivities(value: unknown): readonly ActivityReference[] {
	if (!Array.isArray(value) || value.length === 0) {
		throw new TypeError('Engine provider must advertise at least one activity definition.');
	}
	const descriptors = Object.getOwnPropertyDescriptors(value);
	const activities: ActivityReference[] = [];
	for (let index = 0; index < value.length; index += 1) {
		const descriptor = descriptors[String(index)];
		if (descriptor === undefined || !('value' in descriptor)) {
			throw new TypeError('Engine provider activities must be a dense data array without accessors.');
		}
		const activity = descriptor.value;
		if (
			typeof activity !== 'object' || activity === null || (activity as { readonly kind?: unknown }).kind !== 'activity'
		) {
			throw new TypeError(`Engine provider activity at index ${index} must be an activity definition.`);
		}
		activities.push(activity as ActivityReference);
	}
	return Object.freeze(activities);
}
/** Read one data property through the prototype chain without executing getters. */
function dataProperty(value: object, key: PropertyKey, name: string): unknown {
	for (let current: object | null = value; current !== null; current = Object.getPrototypeOf(current)) {
		const descriptor = Object.getOwnPropertyDescriptor(current, key);
		if (descriptor === undefined) continue;
		if (!('value' in descriptor)) throw new TypeError(`${name} must be a data property, not an accessor.`);
		return descriptor.value;
	}
	return undefined;
}
/** Read one required provider method without executing accessors. */
function methodProperty<Method extends (...args: never[]) => unknown>(
	value: object,
	key: PropertyKey,
	name: string,
): Method {
	const method = dataProperty(value, key, name);
	if (typeof method !== 'function') throw new TypeError(`${name} must be a function.`);
	return method as Method;
}
/** Read one optional provider method without executing accessors. */
function optionalMethodProperty<Method extends (...args: never[]) => unknown>(
	value: object,
	key: PropertyKey,
	name: string,
): Method | undefined {
	const method = dataProperty(value, key, name);
	if (method === undefined) return undefined;
	if (typeof method !== 'function') throw new TypeError(`${name} must be a function when provided.`);
	return method as Method;
}
/** Capture a provider's disposal method only when ownership transfers. */
function providerDisposer(provider: EngineProvider): (() => void | Promise<void>) | undefined {
	const asyncDispose = optionalMethodProperty<() => Promise<void>>(
		provider,
		Symbol.asyncDispose,
		'Engine provider asyncDispose',
	);
	if (asyncDispose !== undefined) return () => asyncDispose.call(provider);
	const dispose = optionalMethodProperty<() => void>(provider, Symbol.dispose, 'Engine provider dispose');
	return dispose === undefined ? undefined : () => dispose.call(provider);
}
/** Reject malformed engine identity before an executor joins dispatch. */
function assertEngine(value: EngineRegistrationOptions['engine']): void {
	if (typeof value !== 'object' || value === null || value.kind !== 'activity-engine') {
		throw new TypeError('Executor requires an activity-engine definition.');
	}
	assert.id(value.id, 'activity engine');
}
/** Convert a non-calendar lease duration to a host timer interval. */
function milliseconds(value: Temporal.Duration): number {
	if (value.years !== 0 || value.months !== 0 || value.weeks !== 0) {
		throw new TypeError('Executor lease duration cannot contain calendar units.');
	}
	return value.total({ unit: 'milliseconds' });
}
export {
	assertEngine,
	declaredFailure,
	delay,
	milliseconds,
	normalizeProvider,
	retryFailure,
	retryFault,
	storedFailure,
};
