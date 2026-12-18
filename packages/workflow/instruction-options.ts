import * as recordCore from '@okikio/collection/record';
import { freeze as freezeAffinity } from './affinity.ts';
import * as assert from './assert.ts';
import * as placement from './placement.ts';
import * as partition from './partition.ts';
import type {
	ActivityCommandOptions,
	ChildOptions,
	WorkflowAnnotations,
	WorkflowCommandOptions,
	WorkflowOperations,
} from './types.ts';

/** Normalize activity command options, including durable affinity and annotation snapshots. @internal */
function normalizeActivityOptions(options: ActivityCommandOptions): ActivityCommandOptions {
	recordCore.assert(options, 'workflow activity options');
	const affinity = options.affinity === undefined ? undefined : freezeAffinity(options.affinity);
	const annotations = options.annotations === undefined ? undefined : freezeAnnotations(options.annotations);
	return Object.freeze({
		...(options.location === undefined ? {} : { location: placement.SelectionSchema.parse(options.location) }),
		...(options.key === undefined ? {} : { key: options.key }),
		...(annotations === undefined ? {} : { annotations }),
		...(affinity === undefined ? {} : { affinity }),
		...(options.scope === undefined ? {} : { scope: partition.scope(options.scope) }),
		...(options.demand === undefined ? {} : { demand: partition.demand(options.demand) }),
		...(options.constraints === undefined ? {} : { constraints: partition.constraints(options.constraints) }),
	});
}

/** Normalize child-workflow options so nested metadata cannot change after operation creation. @internal */
function normalizeChildOptions(options: ChildOptions): ChildOptions {
	recordCore.assert(options, 'workflow child options');
	if (
		options.cancellation !== undefined && !['follow-parent', 'request', 'independent'].includes(options.cancellation)
	) {
		throw new TypeError('workflow child cancellation must be follow-parent, request, or independent.');
	}
	if (options.result !== undefined && options.result !== 'wait' && options.result !== 'discard') {
		throw new TypeError('workflow child result must be wait or discard.');
	}
	const annotations = options.annotations === undefined ? undefined : freezeAnnotations(options.annotations);
	return Object.freeze({
		...(options.location === undefined ? {} : { location: placement.SelectionSchema.parse(options.location) }),
		...(options.key === undefined ? {} : { key: options.key }),
		...(annotations === undefined ? {} : { annotations }),
		...(options.cancellation === undefined ? {} : { cancellation: options.cancellation }),
		...(options.result === undefined ? {} : { result: options.result }),
	});
}

/**
 * Extracts stable instruction metadata used by diagnostics and the durable instruction description.
 *
 * @internal
 */
function instructionMetadata(
	options: WorkflowCommandOptions,
): Readonly<{ readonly key?: string; readonly annotations?: WorkflowAnnotations }> {
	recordCore.assert(options, 'workflow command options');
	if (options.key !== undefined) assert.stableKey(options.key);
	return {
		...(options.key === undefined ? {} : { key: options.key }),
		...(options.annotations === undefined ? {} : { annotations: freezeAnnotations(options.annotations) }),
	};
}

/**
 * Snapshots annotations so later compilation cannot observe caller mutation.
 *
 * @internal
 */
function freezeAnnotations(value: WorkflowAnnotations): WorkflowAnnotations {
	const snapshot = recordCore.snapshot(value, 'workflow annotations');
	for (const [key, annotation] of recordCore.entries(snapshot, 'workflow annotations')) {
		if (
			typeof annotation !== 'string' && typeof annotation !== 'boolean' &&
			(typeof annotation !== 'number' || !Number.isFinite(annotation))
		) {
			throw new TypeError(`workflow annotation ${JSON.stringify(key)} must be a string, boolean, or finite number.`);
		}
	}
	return snapshot;
}

/**
 * Snapshots record so later compilation cannot observe caller mutation.
 *
 * @internal
 */
function freezeRecord<Values extends Readonly<Record<string, unknown>>>(value: Values): Values {
	return recordCore.snapshot(value, 'workflow operation record');
}

/** Require at least one iterable branch with a unique record key suitable for stable replay paths. */
function assertOperations(value: WorkflowOperations): void {
	recordCore.assert(value, 'workflow operation record');
	if (recordCore.keys(value, 'workflow operation record').length === 0) {
		throw new TypeError('Workflow control instruction requires at least one operation.');
	}
	for (const [key, childOperation] of recordCore.entries(value, 'workflow operation record')) {
		assert.stableKey(key);
		assert.operation(childOperation);
	}
}
export {
	assertOperations,
	freezeAnnotations,
	freezeRecord,
	instructionMetadata,
	normalizeActivityOptions,
	normalizeChildOptions,
};
