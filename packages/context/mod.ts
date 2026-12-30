/**
 * Give an operation and its nested work one cancellation signal, clock, and cleanup owner. For example, a
 * request can give a download a shorter deadline while keeping it within the request's lifetime.
 *
 * Create an owner, derive a child when work needs its own lifetime, and register cleanup with the owner
 * that acquired the resource. Call extend(request, fields) to add local data or operations while sharing
 * the request's cancellation and cleanup. The original request stays unchanged.
 * Keep extensions in const bindings. Disposing one also closes its owner.
 * The alias with(request, fields) has the same behavior.
 *
 * Snapshots carry identity and deadlines across a transport. They do not transfer resources or
 * cancellation listeners. TestClock lets tests advance logical time explicitly.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * const clock = new context.TestClock();
 * await using parent = context.create({ id: 'import', clock });
 * await using child = context.timeout(parent, { seconds: 2 });
 * const waiting = context.sleep(child, { seconds: 1 });
 * clock.advance({ seconds: 1 });
 * await waiting;
 * console.log(context.remaining(child)?.total('milliseconds'));
 * ```
 *
 * @module
 */

export type {
	ChildOptions,
	Clock,
	Context,
	CreateOptions,
	Fields,
	Owned,
	Owner,
	Resources,
	RestoreOptions,
	Snapshot,
} from './types.ts';

export type { Extended, InvalidMethods, Method, receiver } from './core.ts';

export * as state from './state/mod.ts';
export * as events from './events.ts';
export { create as createState } from './state/mod.ts';
export { from as fromEvents } from './events.ts';

export { SystemClock, TestClock } from './clock.ts';

export { isSnapshot, observe, restore, snapshot } from './snapshot.ts';

export { combineSignals } from './signal.ts';
export { delay } from './delay.ts';
export { settles, sleep, sleep as wait, waitForCallback, waitForCallback as waitFor } from './waiting.ts';
export {
	cancel,
	cancelled,
	cause,
	check,
	child,
	child as clone,
	ContextCancelledError,
	ContextDeadlineExceededError,
	create,
	deadline,
	extend,
	method,
	msUntil,
	remaining,
	timeout,
	view,
	view as with,
} from './core.ts';
