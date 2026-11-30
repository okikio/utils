import { DisposableStack } from '@okikio/dispose';

/** Compose cancellation signals for an unowned view. */
export function combineSignals(signals: Iterable<AbortSignal | undefined>): AbortSignal {
	const active = [...signals].filter((signal): signal is AbortSignal => signal !== undefined);
	if (active.length === 0) return new AbortController().signal;
	if (active.length === 1) return active[0]!;
	return AbortSignal.any(active);
}

/**
 * Forward a parent abort exactly once and return the listener removal function.
 *
 * A parent that is already aborted must cancel the child before it is returned.
 * The child owner calls the returned function during cleanup, so the parent
 * never retains a completed operation through this listener.
 *
 * @internal
 */
export function linkSignal(parent: AbortSignal | undefined, childController: AbortController): () => void {
	if (parent === undefined) return () => {};
	const abort = () => {
		if (!childController.signal.aborted) childController.abort(parent.reason);
	};
	if (parent.aborted) {
		abort();
		return () => {};
	}
	// Structural hosts can attach a listener and then throw. Register its removal
	// first so construction failure releases that partial acquisition, preserving
	// both setup and cleanup failures through the standard disposal protocol.
	using registration = new DisposableStack();
	registration.defer(() => parent.removeEventListener('abort', abort));
	parent.addEventListener('abort', abort, { once: true });
	if (parent.aborted) abort();
	const linked = registration.move();
	return () => linked.dispose();
}
