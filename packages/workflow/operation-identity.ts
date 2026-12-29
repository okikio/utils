import * as assert from './assert.ts';
import type { WorkflowCompletionAny, WorkflowInstruction, WorkflowOperation } from './types.ts';
import { CancelledError, FaultError } from './errors.ts';

/**
 * Associates immutable author-facing operations with their serializable instruction without exposing
 * mutable state.
 */
const operationInstructions = new WeakMap<object, WorkflowInstruction>();

/** Create an author-facing operation backed by one instruction. */
export function operation<Value, Failure = never>(instruction: WorkflowInstruction): WorkflowOperation<Value, Failure> {
	assert.instruction(instruction);
	const value = Object.freeze({
		/**
		 * Returns the native iterator view used by synchronous iteration protocols.
		 *
		 * @internal
		 */
		*[Symbol.iterator](): Generator<WorkflowInstruction, Value, WorkflowCompletionAny> {
			const completion = yield instruction;
			if (completion.type === 'success') return completion.value as Value;
			if (completion.type === 'failure') throw completion.failure;
			if (completion.type === 'fault') throw new FaultError(completion.fault);
			throw new CancelledError(completion.reason);
		},
	});
	operationInstructions.set(value, instruction);
	return value;
}

/**
 * Recover the instruction associated with an operation authored by this module.
 *
 * The WeakMap keeps operation identity exact without exposing a mutable field.
 * A look-alike iterable cannot supply an authoritative instruction.
 *
 * @internal
 */
export function instructionOf(value: WorkflowOperation<unknown, unknown>, label: string): WorkflowInstruction {
	assert.operation(value);
	const instruction = operationInstructions.get(value as object);
	if (instruction === undefined) {
		throw new TypeError(`${label} must come from a workflow or activity operation creator.`);
	}
	return instruction;
}

/** Built-in operations create a fresh iterator on every visit. A caller can
 * also supply a generator object, whose iterator is the already advanced object.
 * Only the former can be revisited from a suspended parent without replay. */
export function repeatable(operation: WorkflowOperation<unknown, unknown>): boolean {
	return operationInstructions.has(operation);
}

/** Only built-in, single-step operations can finish without parking a branch.
 * Inspect the existing description without starting a user generator. */
export function local(operation: WorkflowOperation<unknown, unknown>): boolean {
	return operationInstructions.get(operation)?.type === 'step';
}
