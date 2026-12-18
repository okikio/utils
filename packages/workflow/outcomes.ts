/** Workflow outcomes: signals, faults, success, failure and cancellation, and how completions are encoded for history. @module */
import { temporal } from '@okikio/duration/temporal';
import * as codec from '@okikio/schema/codec';
import * as contextCore from '@okikio/context';
import * as failures from '@okikio/result/failure';
import * as faultCore from '@okikio/result/fault';
import * as result from '@okikio/result';
import * as recordCore from '@okikio/collection/record';
import * as schema from '@okikio/schema';
import * as durable from './durable.ts';
import type { Cause, Exit } from './kernel.ts';
import type {
	WorkflowCancelled,
	WorkflowCompletionAny,
	WorkflowDefinition,
	WorkflowFailure,
	WorkflowFault,
	WorkflowInstruction,
	WorkflowOperation,
	WorkflowSchema,
	WorkflowSignal,
	WorkflowSuccess,
} from './types.ts';
import * as assert from './assert.ts';
import { CancelledError, CleanupFailureError, ContinueAsNewError, FaultError } from './errors.ts';
import { instructionOf } from './instructions.ts';

/** Define one immutable signal contract. */
export function signal<const Contract extends WorkflowSchema>(
	input: Readonly<{ readonly id: string; readonly description?: string; readonly value: Contract }>,
): WorkflowSignal<codec.ContractOutput<Contract>>;

/** Define an event from its short name and value contract. */
export function signal<const Contract extends WorkflowSchema>(
	id: string,
	value: Contract,
): WorkflowSignal<codec.ContractOutput<Contract>>;

/** Define a named workflow event and its payload contract. */
export function signal<const Contract extends WorkflowSchema>(
	input: string | Readonly<{ readonly id: string; readonly description?: string; readonly value: Contract }>,
	value?: Contract,
): WorkflowSignal<codec.ContractOutput<Contract>> {
	const options = typeof input === 'string' ? { id: input, value } : input;
	recordCore.assert(options, 'workflow signal definition');
	assert.identifier(options.id, 'workflow signal');
	if (options.value === undefined) throw new TypeError('Workflow signal requires a value contract.');
	schema.assert(codec.input(options.value), 'workflow signal schema');
	return Object.freeze({ kind: 'workflow-signal', ...options, value: options.value }) as WorkflowSignal<
		codec.ContractOutput<Contract>
	>;
}

/** Convert one provider result into the completion consumed by the workflow generator. */
export function activityCompletion(result: import('./types.ts').ActivityAttemptResultType): WorkflowCompletionAny {
	if (result.type === 'success') return success(result.value);
	if (result.type === 'failure') return failed(result.failure);
	if (result.type === 'cancelled') return cancelled(result.reason);
	if (result.type === 'lost') return fault(result.reason);
	return fault(result.fault);
}

/** Create a successful completion. */
export function success<Value>(value: Value): WorkflowSuccess<Value> {
	return Object.freeze({ type: 'success', value });
}

/** Create a declared-failure completion. */
export function failed<Failure>(failure: Failure): WorkflowFailure<Failure> {
	return Object.freeze({ type: 'failure', failure });
}

/** Create an unexpected-fault completion. */
export function fault(reason: unknown): WorkflowFault {
	return Object.freeze({ type: 'fault', fault: reason });
}

/** Create a cancelled completion. */
export function cancelled(reason: unknown): WorkflowCancelled {
	return Object.freeze({ type: 'cancelled', reason });
}

/** Project a branch exit for the Promise interpreter; successful exits return the no-failure marker. */
export function exitFailure<Value>(exit: Exit<Value>): unknown | undefined {
	if (exit.type === 'success') return undefined;
	return causeFailure(exit.cause);
}

/** Restore fault and cancellation wrappers; retain ordered secondary causes as cleanup failures. */
function causeFailure(cause: Cause): unknown {
	if (cause.type === 'failure') return cause.failure;
	if (cause.type === 'fault') return new FaultError(cause.fault);
	if (cause.type === 'cancelled') return new CancelledError(cause.reason);
	const failures = cause.causes.map(causeFailure);
	const primary = failures[0];
	return failures.length <= 1 ? primary : new CleanupFailureError(primary, failures.slice(1));
}

/** Encode one workflow completion into data a durable History can persist directly. */
export async function encodeCompletion(
	instruction: WorkflowInstruction,
	completion: WorkflowCompletionAny,
): Promise<import('./types.ts').HistoryCompletionType> {
	if (completion.type === 'success') {
		return Object.freeze({
			type: 'success',
			value: durable.value(await transferSuccess(instruction, completion.value, 'write'), 'workflow success'),
		});
	}
	if (completion.type === 'failure') {
		if (failures.isOccurrence(completion.failure)) {
			const encoded = await failures.encode(completion.failure);
			const data = durable.snapshot(encoded.data, 'workflow failure data');
			return Object.freeze({
				type: 'failure',
				failure: Object.freeze({
					kind: 'occurrence',
					value: Object.freeze({ id: encoded.id, data, message: encoded.message }),
				}),
			});
		}
		return Object.freeze({
			type: 'failure',
			failure: Object.freeze({ kind: 'value', value: durable.value(completion.failure, 'workflow failure') }),
		});
	}
	if (completion.type === 'cancelled') {
		return Object.freeze({
			type: 'cancelled',
			reason: durable.value(faultCore.encode(completion.reason), 'workflow cancellation'),
		});
	}
	return Object.freeze({ type: 'fault', fault: durable.value(faultCore.encode(completion.fault), 'workflow fault') });
}

/** Decode one persisted completion through exact definitions imported by the replayed workflow. */
export async function decodeCompletion(
	workflow: WorkflowDefinition,
	instruction: WorkflowInstruction,
	completion: import('./types.ts').HistoryCompletionType,
): Promise<WorkflowCompletionAny> {
	if (completion.type === 'success') {
		return success(await transferSuccess(instruction, durable.restore(completion.value), 'read', workflow));
	}
	if (completion.type === 'cancelled') return cancelled(durable.restore(completion.reason));
	if (completion.type === 'fault') return fault(durable.restore(completion.fault));
	if (completion.failure.kind === 'value') return failed(durable.restore(completion.failure.value));
	const trusted = workflowFailures(workflow);
	return failed(await failures.decode(completion.failure.value, trusted));
}

/**
 * Carry successful application values through the exact contract that authored
 * each instruction. Composite controls retain individual completion envelopes,
 * so undefined results and declared failures remain distinguishable during replay.
 */
async function transferSuccess(
	instruction: WorkflowInstruction,
	value: unknown,
	direction: 'read' | 'write',
	workflow?: WorkflowDefinition,
): Promise<unknown> {
	const transfer = direction === 'write' ? codec.write : codec.read;
	if (instruction.type === 'activity') return await transfer(instruction.activity.result, value);
	if (instruction.type === 'child-workflow') {
		return instruction.options.result === 'discard' ? undefined : await transfer(instruction.workflow.result, value);
	}
	if (instruction.type === 'sleep') {
		if (direction === 'write' && value instanceof temporal.Instant) return value.toString();
		if (direction === 'read' && typeof value === 'string') return temporal.Instant.from(value);
		throw new TypeError('Invalid relative timer completion.');
	}
	if (instruction.type === 'wait') return await transfer(instruction.signal.value, value);
	if (instruction.type === 'wait-event') {
		recordCore.assert(value, 'event completion');
		if (value.type === 'timeout') return { type: 'timeout' };
		if (value.type !== 'received') throw new TypeError('Invalid event completion.');
		return direction === 'write'
			? {
				type: 'received',
				value: durable.value(await codec.write(instruction.event.value, value.value), 'event result'),
			}
			: {
				type: 'received',
				value: await codec.read(
					instruction.event.value,
					durable.restore(value.value as import('./types.ts').HistoryValueType),
				),
			};
	}
	if (instruction.category !== 'control') return value;
	const nested = async (
		operation: WorkflowOperation<unknown, unknown>,
		input: unknown,
		settled = false,
	): Promise<unknown> => {
		const child = instructionOf(operation, 'History child operation');
		if (direction === 'write') {
			if (!settled) return await encodeCompletion(child, success(input));
			recordCore.assert(input, 'settled result');
			if (input.ok !== true && input.ok !== false) throw new TypeError('Invalid settled result.');
			return await encodeCompletion(child, input.ok ? success(input.value) : failed(input.failure));
		}
		if (workflow === undefined) throw new TypeError('History decoding requires an exact workflow definition.');
		recordCore.assert(input, 'recorded completion');
		const completion = await decodeCompletion(
			workflow,
			child,
			input as unknown as import('./types.ts').HistoryCompletionType,
		);
		if (completion.type === 'success') return settled ? result.ok(completion.value) : completion.value;
		if (completion.type === 'failure' && settled) return result.fail(completion.failure);
		throw new TypeError('A successful control result contains an incompatible recorded completion.');
	};
	if (instruction.type === 'retry') return await nested(instruction.operation, value);
	if (instruction.type === 'map') {
		if (!Array.isArray(value) || value.length !== instruction.entries.length) {
			throw new TypeError('Invalid mapped history result.');
		}
		return await Promise.all(
			instruction.entries.map((entry, index) =>
				nested(entry.operation, value[index], instruction.failure === 'settle')
			),
		);
	}
	recordCore.assert(value, 'control history result');
	if (instruction.type === 'race') {
		if (typeof value.key !== 'string' || !Object.hasOwn(instruction.operations, value.key)) {
			throw new TypeError('Invalid recorded race winner.');
		}
		const operation = instruction.operations[value.key]!;
		return direction === 'write'
			? { key: value.key, completion: await nested(operation, value.value) }
			: { key: value.key, value: await nested(operation, value.completion) };
	}
	const entries = await Promise.all(
		Object.entries(instruction.operations).map(async ([key, operation]) => {
			if (!Object.hasOwn(value, key)) throw new TypeError(`Missing recorded parallel result ${JSON.stringify(key)}.`);
			return [key, await nested(operation, value[key], instruction.failure === 'settle')] as const;
		}),
	);
	return Object.fromEntries(entries);
}

/** Collect exact failure definitions reachable from one workflow without global registration. */
function workflowFailures(workflow: WorkflowDefinition): readonly import('@okikio/result/failure').Definition[] {
	const failures = new Set<import('@okikio/result/failure').Definition>();
	for (const failure of workflow.failures) failures.add(failure);
	for (const activity of workflow.activities) for (const failure of activity.failures) failures.add(failure);
	// A child workflow may expose only failures declared by its own public
	// contract. Its internal activities are not part of the parent's authority.
	for (const child of workflow.workflows) for (const failure of child.failures) failures.add(failure);
	return Object.freeze([...failures]);
}

/**

 * Exclude faults, continuation, cleanup defects and cancellation from settled business results and

 * logical retries.

 */
export function isTerminalError(error: unknown): boolean {
	return error instanceof FaultError || error instanceof ContinueAsNewError || error instanceof CleanupFailureError ||
		isCancellation(error);
}

/** Recognize workflow cancellation wrappers and the context cancellation family. */
export function isCancellation(error: unknown): boolean {
	return error instanceof CancelledError ||
		contextCore.cancelled(error);
}

/** Unwrap recognized cancellation errors while preserving other values unchanged. */
export function cancellationReason(error: unknown): unknown {
	if (error instanceof CancelledError || error instanceof contextCore.ContextCancelledError) return error.reason;
	return error;
}
