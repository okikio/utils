/** Run sibling branches under one owner, cancel the rest on the first failure, and close workflow iterators. @module */
import * as contextCore from '@okikio/context';
import { Branch } from './branch.ts';
import * as kernelOperation from './operation.ts';
import { Reducer } from './reducer.ts';
import { Scope } from './scope.ts';
import type { WorkflowCompletionAny, WorkflowContext, WorkflowInstruction } from './types.ts';
import * as assert from './assert.ts';
import { CancelledError, CleanupFailureError, CleanupInstructionError } from './errors.ts';
import { workflowContext } from './context.ts';
import { exitFailure } from './outcomes.ts';

/**
 * Owns the internal sibling cancellation state used by the durable workflow interpreter.
 *
 * @internal
 */
export class SiblingCancellation {
	readonly reason: unknown;

	constructor(reason: unknown) {
		this.reason = reason;
	}
}

/**

 * Run synchronous generator finally code. A yielded instruction is a cleanup defect; asynchronous

 * cleanup must be registered with defer().

 */
export function closeIterator<Value>(iterator: Generator<WorkflowInstruction, Value, WorkflowCompletionAny>):
	| Readonly<{ readonly success: true }>
	| Readonly<{ readonly success: false; readonly failure: unknown }> {
	try {
		const step = iterator.return?.(undefined as never);
		if (step !== undefined && !step.done) {
			return Object.freeze({ success: false, failure: new CleanupInstructionError(step.value) });
		}
		return Object.freeze({ success: true });
	} catch (error) {
		return Object.freeze({ success: false, failure: error });
	}
}

/**

 * Admit at most concurrency branches; stop admission after the first failure and join sibling cleanup

 * before returning.

 */
export async function ownedBounded<WorkflowInput, Output>(
	values: readonly WorkflowInput[],
	concurrency: number,
	ctx: WorkflowContext,
	executeValue: (value: WorkflowInput, ctx: WorkflowContext, index: number) => Promise<Output>,
): Promise<Output[]> {
	if (values.length === 0) return [];
	const maximum = Math.min(assert.concurrency(concurrency, 'concurrency'), values.length);
	const reducer = new Reducer();
	const scope = new Scope();
	const valuesByIndex = new Array<Output>(values.length);
	const active = new Map<number, Branch<Output>>();
	const failures: unknown[] = [];
	let nextIndex = 0;
	let primary: unknown;
	let hasPrimary = false;

	const launch = (index: number): void => {
		const branch = createBranch(
			reducer,
			ctx,
			`workflow branch ${index}`,
			(branchCtx) => executeValue(values[index]!, branchCtx, index),
		);
		scope.addChild(branch);
		active.set(index, branch);
		void branch.start().then((exit) => {
			active.delete(index);
			const failure = exitFailure(exit);
			if (failure === undefined && exit.type === 'success') valuesByIndex[index] = exit.value;
			else if (!hasPrimary) {
				primary = failure;
				hasPrimary = true;
				const reason = new SiblingCancellation(failure);
				void scope.close(reason);
			} else if (!isSiblingCancellation(failure)) failures.push(failure);
		});
	};

	while (active.size < maximum && nextIndex < values.length) launch(nextIndex++);
	while (active.size > 0) {
		await Promise.race([...active.values()].map((branch) => branch.settled()));
		while (!hasPrimary && active.size < maximum && nextIndex < values.length) launch(nextIndex++);
	}
	await scope.close(hasPrimary ? new SiblingCancellation(primary) : undefined);
	if (hasPrimary) {
		if (failures.length > 0) throw new CleanupFailureError(primary, failures);
		throw primary;
	}
	return valuesByIndex;
}

/**
 * Runs child workflow operations with fail-fast semantics and waits for sibling cancellation and cleanup before returning the failure.
 *
 * @internal
 */
export async function failFast<WorkflowInput, Output>(
	values: readonly WorkflowInput[],
	concurrency: number,
	ctx: WorkflowContext,
	executeValue: (value: WorkflowInput, ctx: WorkflowContext, index: number) => Promise<Output>,
): Promise<Output[]> {
	return await ownedBounded(values, concurrency, ctx, executeValue);
}

/**
 * Creates the live branch used to execute one child workflow operation under structured ownership.
 *
 * @internal
 */
export function createBranch<Output>(
	reducer: Reducer,
	ctx: WorkflowContext,
	name: string,
	executeValue: (ctx: WorkflowContext) => Promise<Output>,
): Branch<Output> {
	return new Branch(
		kernelOperation.fromPromise(name, async (signal) => {
			await using owned = contextCore.child(ctx, { signal });
			return await executeValue(workflowContext(ctx, owned));
		}),
		reducer,
	);
}

/** Combine the scope path with an explicit encoded key, or its sequence position, and the instruction kind. */
export function instructionPath(base: string, index: number, instruction: WorkflowInstruction): string {
	const segment = instruction.key === undefined ? String(index) : encodeURIComponent(instruction.key);
	return `${base}/${segment}:${instruction.type}`;
}

/**

 * Reject a repeated explicit instruction key within this sequential scope before history can confuse

 * two requests.

 */
export function assertUniqueKey(keys: Set<string>, instruction: WorkflowInstruction): void {
	if (instruction.key === undefined) return;
	assert.stableKey(instruction.key);
	if (keys.has(instruction.key)) {
		throw new TypeError(
			`Workflow program yielded duplicate instruction key ${JSON.stringify(instruction.key)} in one scope.`,
		);
	}
	keys.add(instruction.key);
}

/**

 * Identify cancellation introduced by this control owner, so ordinary loser shutdown does not become

 * an extra cleanup defect.

 */
export function isSiblingCancellation(error: unknown): boolean {
	if (error instanceof CancelledError) return error.reason instanceof SiblingCancellation;
	if (error instanceof contextCore.ContextCancelledError) return error.reason instanceof SiblingCancellation;
	return false;
}
