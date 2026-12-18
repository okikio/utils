import { MAX_ACTIVE_CHILDREN } from './scope.ts';
import type {
	BranchView,
	Cause,
	ChildHandle,
	Exit,
	Resolve,
	Step,
	StepExit,
	Supervision,
	WorkflowOperation,
} from './kernel.ts';

/**
 * Carry a structured terminal cause through generator throws without losing its cancellation or cleanup classification.
 *
 * @internal
 */
class CauseError extends Error {
	readonly cause_: Cause;

	constructor(cause: Cause) {
		super('Live operation failed.');
		this.cause_ = cause;
	}
}

/** Create an operation that returns an already available value. */
export function value<Value>(result: Value): WorkflowOperation<Value> {
	return Object.freeze({
		/**
		 * Build the operation lazily; Branch owns advancement and any yielded Step.
		 *
		 * @internal
		 */
		*[Symbol.iterator](): Generator<Step<unknown>, Value, Exit<unknown>> {
			yield* [];
			return result;
		},
	});
}

/**
 * Adapt one AbortSignal-aware Promise producer into an owned Step.
 *
 * Cancellation does not pretend to force-stop an arbitrary Promise. The branch
 * aborts its signal, calls the Step discard function, and waits until the
 * producer settles before unwind can continue.
 */
export function fromPromise<Value>(
	name: string,
	producer: (signal: AbortSignal, checkpoint: () => Promise<void>) => Promise<Value>,
): WorkflowOperation<Value> {
	if (name.trim().length === 0) throw new TypeError('Promise operation name must not be empty.');
	return stepOperation<Value>(Object.freeze({
		name,
		/**
		 * Start this Step and return its discard acknowledgement path; Branch waits for that acknowledgement before unwind.
		 *
		 * @internal
		 */
		enter(resolve: Resolve<Value>, branch: BranchView): StepExit {
			let settled = false;
			let discardDone: Resolve<void> | undefined;
			const settleDiscard = (): void => {
				if (discardDone === undefined) return;
				const done = discardDone;
				discardDone = undefined;
				done(Object.freeze({ type: 'success', value: undefined }));
			};
			void producer(branch.signal, () => branch.checkpoint()).then(
				(value) => {
					if (!settled) {
						settled = true;
						resolve(Object.freeze({ type: 'success', value }));
					}
					settleDiscard();
				},
				(failure) => {
					if (!settled) {
						settled = true;
						const cause = Object.freeze({ type: 'failure', failure } satisfies Cause);
						resolve(Object.freeze({ type: 'failure', cause }));
					}
					settleDiscard();
				},
			);
			return (done) => {
				if (settled) done(Object.freeze({ type: 'success', value: undefined }));
				else discardDone = done;
			};
		},
	}));
}

/** Adapt a callback source with an explicit discard operation. */
export function fromCallback<Value>(
	name: string,
	start: (
		resolve: (value: Value) => void,
		reject: (failure: unknown) => void,
		signal: AbortSignal,
	) => void | (() => void | Promise<void>),
): WorkflowOperation<Value> {
	if (name.trim().length === 0) throw new TypeError('Callback operation name must not be empty.');
	return stepOperation<Value>(Object.freeze({
		name,
		/**
		 * Start this Step and return its discard acknowledgement path; Branch waits for that acknowledgement before unwind.
		 *
		 * @internal
		 */
		enter(resolve: Resolve<Value>, branch: BranchView): StepExit {
			let settled = false;
			const finish = (exit: Exit<Value>): void => {
				if (settled) return;
				settled = true;
				resolve(exit);
			};
			const discard = start(
				(value) => finish(Object.freeze({ type: 'success', value })),
				(failure) => {
					const cause = Object.freeze({ type: 'failure', failure } satisfies Cause);
					finish(Object.freeze({ type: 'failure', cause }));
				},
				branch.signal,
			);
			return (done) => {
				if (discard === undefined) return done(Object.freeze({ type: 'success', value: undefined }));
				let released: void | Promise<void>;
				try {
					released = discard();
				} catch (failure) {
					const cause = Object.freeze({ type: 'failure', failure } satisfies Cause);
					done(Object.freeze({ type: 'failure', cause }));
					return;
				}
				void Promise.resolve(released).then(
					() => done(Object.freeze({ type: 'success', value: undefined })),
					(failure) => done(Object.freeze({ type: 'failure', cause: Object.freeze({ type: 'failure', failure }) })),
				);
			};
		},
	}));
}

/** Register asynchronous cleanup on the current branch Scope. */
export function defer(dispose: () => void | PromiseLike<void>): WorkflowOperation<void> {
	return stepOperation(Object.freeze({
		name: 'defer cleanup',
		/**
		 * Start this Step and return its discard acknowledgement path; Branch waits for that acknowledgement before unwind.
		 *
		 * @internal
		 */
		enter(resolve: Resolve<void>, branch: BranchView): StepExit {
			branch.defer(dispose);
			resolve(Object.freeze({ type: 'success', value: undefined }));
			return (done) => done(Object.freeze({ type: 'success', value: undefined }));
		},
	}));
}

/** Spawn one owned child branch without exposing it outside the local kernel. */
export function spawn<Value>(
	child: WorkflowOperation<Value>,
	supervision: Supervision,
): WorkflowOperation<ChildHandle<Value>> {
	return stepOperation(Object.freeze({
		name: 'spawn child branch',
		/**
		 * Start this Step and return its discard acknowledgement path; Branch waits for that acknowledgement before unwind.
		 *
		 * @internal
		 */
		enter(resolve: Resolve<ChildHandle<Value>>, branch: BranchView): StepExit {
			const handle = branch.spawn(child, supervision);
			resolve(Object.freeze({ type: 'success', value: handle }));
			return (done) => done(Object.freeze({ type: 'success', value: undefined }));
		},
	}));
}

/** Run one child in an owned child Scope and return only after it is terminal. */
export function scoped<Value>(child: WorkflowOperation<Value>): WorkflowOperation<Value> {
	return Object.freeze({
		/**
		 * Build the operation lazily; Branch owns advancement and any yielded Step.
		 *
		 * @internal
		 */
		*[Symbol.iterator](): Generator<Step<unknown>, Value, Exit<unknown>> {
			const handle = yield* spawn(child, 'isolate')[Symbol.iterator]();
			const exit = yield* fromPromise('join scoped child', async () => await handle.result())[Symbol.iterator]();
			if (exit.type === 'success') return exit.value;
			throw new CauseError(exit.cause);
		},
	});
}

/**
 * Run owned children fail-fast and preserve input order.
 *
 * The first failed child stops admission, cancels every unfinished sibling, and
 * waits for those siblings before the failure reaches the caller. Promise.race
 * observes child terminal promises only; Branch and Scope retain ownership.
 */
export function all<const Values extends readonly WorkflowOperation<unknown>[]>(
	operations: Values,
): WorkflowOperation<{ readonly [Key in keyof Values]: WorkflowOperationValue<Values[Key]> }> {
	assertBranchCount(operations.length, 'workflow all');
	return Object.freeze({
		/**
		 * Build the operation lazily; Branch owns advancement and any yielded Step.
		 *
		 * @internal
		 */
		*[Symbol.iterator](): Generator<
			Step<unknown>,
			{ readonly [Key in keyof Values]: WorkflowOperationValue<Values[Key]> },
			Exit<unknown>
		> {
			const handles: ChildHandle<unknown>[] = [];
			for (const child of operations) handles.push(yield* spawn(child, 'isolate')[Symbol.iterator]());
			const exits = new Array<Exit<unknown>>(handles.length);
			const pending = new Set(handles.map((_handle, index) => index));
			while (pending.size > 0) {
				const next = yield* fromPromise('wait for next child', async () =>
					await Promise.race(
						[...pending].map(async (index) => ({ index, exit: await handles[index]!.result() })),
					))[Symbol.iterator]();
				exits[next.index] = next.exit;
				pending.delete(next.index);
				if (next.exit.type !== 'failure') continue;
				const primaryCause = next.exit.cause;

				const cancellations = [...pending].map((index) => handles[index]!.cancel(primaryCause));
				yield* fromPromise('cancel failed siblings', async () => await Promise.all(cancellations).then(() => undefined))
					[Symbol.iterator]();
				const terminal = yield* fromPromise(
					'join failed siblings',
					async () => await Promise.all(handles.map((handle) => handle.result())),
				)[Symbol.iterator]();
				const cleanupCauses = terminal
					.filter((_exit, index) => index !== next.index)
					.filter((exit): exit is Extract<Exit<unknown>, { readonly type: 'failure' }> => exit.type === 'failure')
					.map((exit) => exit.cause)
					.filter((cause) => cause.type !== 'cancelled');
				const causes = cleanupCauses.length === 0 ? [primaryCause] : [primaryCause, ...cleanupCauses];
				throw new CauseError(
					causes.length === 1 ? causes[0]! : Object.freeze({ type: 'multiple', causes: Object.freeze(causes) }),
				);
			}
			return exits.map((exit) => (exit as Extract<Exit<unknown>, { readonly type: 'success' }>).value) as {
				readonly [Key in keyof Values]: WorkflowOperationValue<Values[Key]>;
			};
		},
	});
}

/** Run owned children without sibling cancellation and return every Exit. */
export function allSettled<const Values extends readonly WorkflowOperation<unknown>[]>(
	operations: Values,
): WorkflowOperation<{ readonly [Key in keyof Values]: Exit<WorkflowOperationValue<Values[Key]>> }> {
	assertBranchCount(operations.length, 'workflow allSettled');
	return Object.freeze({
		/**
		 * Build the operation lazily; Branch owns advancement and any yielded Step.
		 *
		 * @internal
		 */
		*[Symbol.iterator](): Generator<
			Step<unknown>,
			{ readonly [Key in keyof Values]: Exit<WorkflowOperationValue<Values[Key]>> },
			Exit<unknown>
		> {
			const handles: ChildHandle<unknown>[] = [];
			for (const child of operations) handles.push(yield* spawn(child, 'collect')[Symbol.iterator]());
			return (yield* fromPromise(
				'join all settled children',
				async () => await Promise.all(handles.map((handle) => handle.result())),
			)[Symbol.iterator]()) as {
				readonly [Key in keyof Values]: Exit<WorkflowOperationValue<Values[Key]>>;
			};
		},
	});
}

/**
 * Return the first terminal owned child after every loser has stopped.
 *
 * Promise.race is only an observer over child `result()` promises. It does not
 * own or cancel those branches. The explicit cancellation and join phase keeps
 * the structured-concurrency guarantee intact.
 */
export function race<const Values extends readonly WorkflowOperation<unknown>[]>(
	operations: Values,
): WorkflowOperation<WorkflowOperationValue<Values[number]>> {
	assertBranchCount(operations.length, 'workflow race');
	if (operations.length === 0) throw new TypeError('Workflow race requires at least one operation.');
	return Object.freeze({
		/**
		 * Build the operation lazily; Branch owns advancement and any yielded Step.
		 *
		 * @internal
		 */
		*[Symbol.iterator](): Generator<Step<unknown>, WorkflowOperationValue<Values[number]>, Exit<unknown>> {
			const handles: ChildHandle<unknown>[] = [];
			for (const child of operations) handles.push(yield* spawn(child, 'isolate')[Symbol.iterator]());
			const first = yield* fromPromise('wait for first child', async () =>
				await Promise.race(
					handles.map(async (handle, index) => ({ index, exit: await handle.result() })),
				))[Symbol.iterator]();
			// Selecting a result does not stop its siblings. Keep the winner private until
			// every losing branch has acknowledged cancellation and finished cleanup.
			const cancellations = handles.map((handle, index) =>
				index === first.index ? Promise.resolve() : handle.cancel(first.exit)
			);
			yield* fromPromise('cancel race losers', async () => await Promise.all(cancellations).then(() => undefined))
				[Symbol.iterator]();
			const settled = yield* fromPromise(
				'join race children',
				async () => await Promise.all(handles.map((handle) => handle.result())),
			)[Symbol.iterator]();
			const cleanupCauses = settled
				.filter((_exit, index) => index !== first.index)
				.filter((exit): exit is Extract<Exit<unknown>, { readonly type: 'failure' }> => exit.type === 'failure')
				.map((exit) => exit.cause)
				.filter((cause) => cause.type !== 'cancelled');
			if (first.exit.type === 'failure') {
				const causes = cleanupCauses.length === 0 ? [first.exit.cause] : [first.exit.cause, ...cleanupCauses];
				throw new CauseError(
					causes.length === 1 ? causes[0]! : Object.freeze({ type: 'multiple', causes: Object.freeze(causes) }),
				);
			}
			if (cleanupCauses.length > 0) {
				throw new CauseError(Object.freeze({ type: 'multiple', causes: Object.freeze(cleanupCauses) }));
			}
			return first.exit.value as WorkflowOperationValue<Values[number]>;
		},
	});
}

/**
 * Adapts a Step factory into a live WorkflowOperation whose settlement remains owned by the executing Branch.
 *
 * @internal
 */
function stepOperation<Value>(step: Step<Value>): WorkflowOperation<Value> {
	return Object.freeze({
		/**
		 * Build the operation lazily; Branch owns advancement and any yielded Step.
		 *
		 * @internal
		 */
		*[Symbol.iterator](): Generator<Step<unknown>, Value, Exit<unknown>> {
			const exit = yield step as Step<unknown>;
			if (exit.type === 'success') return exit.value as Value;
			throw new CauseError(exit.cause);
		},
	});
}

/** Convert an internal operation exception back into a structured Cause. */
export function causeFromError(error: unknown): Cause {
	return error instanceof CauseError ? error.cause_ : Object.freeze({ type: 'failure', failure: error });
}

/** Extract the concrete failure value when callers need to bridge to Promise code. */
export function failureFromCause(cause: Cause): unknown {
	if (cause.type === 'failure') return cause.failure;
	if (cause.type === 'fault') return cause.fault;
	if (cause.type === 'cancelled') return cause.reason;
	const failures = cause.causes.map(failureFromCause);
	return new AggregateError(failures, 'Live operation failed for multiple reasons.');
}

/** Compile-time success value extracted from one internal workflow operation. */
type WorkflowOperationValue<Value> = Value extends WorkflowOperation<infer Output> ? Output : never;

/** Reject dynamic combinators that would exceed the scope active-child safety bound. */
function assertBranchCount(count: number, label: string): void {
	if (count > MAX_ACTIVE_CHILDREN) {
		throw new RangeError(`${label} cannot start more than ${MAX_ACTIVE_CHILDREN} child operations.`);
	}
}
export { fromAsyncIterator, fromIterator, fromReadableStream } from './iteration.ts';
