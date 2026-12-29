/** Short operations that share a worker activation and persist only their answer. @module */
import * as assert from './assert.ts';
import { snapshot } from './durable.ts';
import { instructionMetadata } from './instruction-options.ts';
import { operation } from './operation-identity.ts';
import type {
	LocalStep,
	StepCommand,
	WorkflowCommandOptions,
	WorkflowDurableValue,
	WorkflowOperation,
} from './types.ts';

/**
 * Request a short, repeatable calculation or read. For example, yield* step(Title, url).
 * On PostgreSQL declare workflow.steps in the workflow policy. The callback runs outside
 * the store lock. Its result commits before the generator continues. A crash before
 * commit can repeat the call. Use bounded I/O and JSON values with validation-only schemas.
 * Use an activity for retries, placement, external writes or independent resource limits.
 */
export function step<Input, Value>(
	definition: LocalStep<Input, Value>,
	input: NoInfer<Input>,
	options: WorkflowCommandOptions = {},
): WorkflowOperation<Value> {
	assert.id(definition.id, 'Local step');
	assert.id(definition.version, 'Local step version');
	const { id, version, input: source, result, run } = definition;
	const command = Object.freeze(
		{
			category: 'command',
			type: 'step',
			version: 1,
			step: Object.freeze({ id, version, input: source, result, run }),
			input: snapshot(input, 'local step input'),
			...instructionMetadata(options),
		} satisfies StepCommand,
	);
	return operation(command);
}

/** Keep the wire value separate. A result reader can normalize the value.
 * Storing its output and parsing that again could apply the change twice. */
export async function perform(
	command: StepCommand,
): Promise<{ raw: WorkflowDurableValue; value: WorkflowDurableValue }> {
	const { step, input } = command;
	const raw = snapshot(await step.run(step.input.parse(input)), 'local step result');
	return { raw, value: readAnswer(command, raw) };
}

/** Both the scheduler and a replacement worker return the same immutable JSON value. */
export function readAnswer(command: StepCommand, raw: unknown): WorkflowDurableValue {
	return snapshot(command.step.result.parse(raw), 'validated step result');
}
