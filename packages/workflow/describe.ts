import { encodeHex } from '@std/encoding/hex';
import * as assert from './assert.ts';
import type {
	ActivityCommand,
	ChildWorkflowCommand,
	WorkflowDurableValue,
	WorkflowInstruction,
	WorkflowInstructionDescription,
	WorkflowInstructionIdentity,
} from './types.ts';
import * as durable from './durable.ts';

/**
 * Describe one yielded instruction as JSON-safe durable history data.
 *
 * The description stores exact definition identities and serializable input,
 * but it never stores schemas, generator objects, resource handles, or child
 * operation closures. Control children are verified at their own deterministic
 * paths when the interpreter enters them.
 */
export function describe(instruction: WorkflowInstruction, path: string): WorkflowInstructionDescription {
	assert.instruction(instruction);
	if (path.trim().length === 0) throw new TypeError('Workflow instruction path must not be empty.');
	return Object.freeze({
		path,
		category: instruction.category,
		type: instruction.type,
		version: instruction.version,
		...(instruction.key === undefined ? {} : { key: instruction.key }),
		...(instruction.annotations === undefined ? {} : { annotations: instruction.annotations }),
		payload: describeInstructionPayload(instruction),
	});
}

/**
 * Create the stable SHA-256 identity used to compare replayed instructions.
 *
 * A durable adapter persists this identity before it dispatches external work.
 * On replay, the adapter compares the newly yielded fingerprint with history.
 * A mismatch is workflow divergence and must fail instead of dispatching new
 * work under an old history position.
 */
export async function identify(instruction: WorkflowInstruction, path: string): Promise<WorkflowInstructionIdentity> {
	const description = describe(instruction, path);
	const encoded = new TextEncoder().encode(JSON.stringify(description));
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoded));
	const fingerprint = encodeHex(digest);
	return Object.freeze({ description, fingerprint });
}

/**

 * Include the complete cleanup request in its registration identity, so replay cannot silently

 * replace cleanup work.

 */
export function describeCleanup(
	command: ActivityCommand<unknown, unknown> | ChildWorkflowCommand<unknown, unknown>,
): WorkflowDurableValue {
	if (command.type === 'activity') {
		return durable.snapshot({
			category: command.category,
			type: command.type,
			version: command.version,
			...(command.key === undefined ? {} : { key: command.key }),
			activity: { id: command.activity.id, version: command.activity.version },
			...(command.options.affinity === undefined ? {} : { affinity: command.options.affinity }),
			input: command.input,
			...(command.options.location === undefined ? {} : { location: command.options.location }),
		}, 'cleanup activity command');
	}
	return durable.snapshot({
		category: command.category,
		type: command.type,
		version: command.version,
		...(command.key === undefined ? {} : { key: command.key }),
		workflow: { id: command.workflow.id, version: command.workflow.version },
		input: command.input,
		...(command.options.location === undefined ? {} : { location: command.options.location }),

		cancellation: command.options.cancellation ?? 'follow-parent',
		result: command.options.result ?? 'wait',
	}, 'cleanup child command');
}

/**

 * Copy only the fields that define requested work. Child programs are checked at their own paths, not

 * serialized here.

 */
function describeInstructionPayload(instruction: WorkflowInstruction): WorkflowDurableValue {
	if (instruction.category === 'control') {
		if (instruction.type === 'parallel') {
			return durable.snapshot({
				branches: Object.keys(instruction.operations).sort(),
				failure: instruction.failure,
				...(instruction.concurrency === undefined ? {} : { concurrency: instruction.concurrency }),
			}, 'parallel instruction');
		}
		if (instruction.type === 'race') {
			return durable.snapshot({ branches: Object.keys(instruction.operations).sort() }, 'race instruction');
		}
		if (instruction.type === 'map') {
			return durable.snapshot({
				entries: instruction.entries.map((entry) => entry.key),
				concurrency: instruction.concurrency,
				failure: instruction.failure,
			}, 'map instruction');
		}
		return durable.snapshot({
			maximumAttempts: instruction.maximumAttempts,
			...(instruction.delay === undefined ? {} : { delay: instruction.delay.toString() }),
			backoff: instruction.backoff,
			...(instruction.maximumDelay === undefined ? {} : { maximumDelay: instruction.maximumDelay.toString() }),
			jitter: instruction.jitter,
		}, 'retry instruction');
	}

	if (instruction.type === 'step') {
		const { id, version } = instruction.step;
		return durable.snapshot({ id, version, input: instruction.input }, 'local step');
	}
	if (instruction.type === 'activity') {
		return durable.snapshot({
			activity: { id: instruction.activity.id, version: instruction.activity.version },
			input: instruction.input,
			...(instruction.options.affinity === undefined ? {} : { affinity: instruction.options.affinity }),
			...(instruction.options.location === undefined ? {} : { location: instruction.options.location }),
		}, 'activity command');
	}
	if (instruction.type === 'sleep') {
		return durable.snapshot({ duration: instruction.duration.toString() }, 'sleep command');
	}
	if (instruction.type === 'sleep-until') return durable.snapshot({ until: instruction.until }, 'absolute timer');
	if (instruction.type === 'wait-event') {
		return durable.snapshot({
			event: instruction.event.id,
			key: instruction.eventKey,
			until: instruction.until ?? null,
		}, 'event wait');
	}
	if (instruction.type === 'wait') {
		return durable.snapshot({ signal: instruction.signal.id, input: instruction.input }, 'wait command');
	}
	if (instruction.type === 'child-workflow') {
		return durable.snapshot({
			workflow: { id: instruction.workflow.id, version: instruction.workflow.version },
			input: instruction.input,
			...(instruction.options.location === undefined ? {} : { location: instruction.options.location }),
			cancellation: instruction.options.cancellation ?? 'follow-parent',
			result: instruction.options.result ?? 'wait',
		}, 'child workflow command');
	}
	if (instruction.type === 'effect') {
		return durable.snapshot({ effect: instruction.effect.id, value: instruction.value }, 'effect command');
	}
	if (instruction.type === 'defer') {
		return durable.snapshot({ cleanup: describeCleanup(instruction.cleanup) }, 'defer command');
	}
	return durable.snapshot({ input: instruction.input }, 'continue-as-new command');
}
