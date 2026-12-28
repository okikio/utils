/** Replay completed fixtures through the production interpreter without external command dispatch. @module */
import * as json from '@okikio/collection/record/json';
import type { Context } from '@okikio/context';
import * as codec from '@okikio/schema/codec';
import * as durable from '../durable.ts';
import * as workflow from '../mod.ts';
import { ReplayError } from '../history.ts';
import { freeze } from '../testing.ts';
import type { FixtureType, LimitsType } from '../testing.ts';
import type { History, WorkflowDefinition, WorkflowImplementation, WorkflowResult } from '../types.ts';
/** Replay stops at the first missing, changed or extra authoritative instruction. */
export class ReplayCheckError extends Error {
	/** Exact diagnostic category; program/codec defects retain their original errors. */
	readonly code: 'definition' | 'legacy' | 'order' | 'missing' | 'extra' | 'opaque' | 'result';
	/** Deterministic instruction path, if the mismatch belongs to an instruction. */
	readonly path: string | undefined;
	/** Create a replay check error. */
	constructor(code: ReplayCheckError['code'], path?: string) {
		super(`Workflow replay ${code}${path === undefined ? '' : ` at ${path}`}.`);
		this.name = 'ReplayCheckError';
		this.code = code;
		this.path = path;
	}
}
// A key identifies an operation within its sequential branch. Parallel siblings
// have independent cursors because their arrival order is not deterministic.
function scope(path: string): string {
	return path.slice(0, path.lastIndexOf('/'));
}
/**
 * Replay one bounded complete fixture using only saved instruction completions. Missing steps never call next().
 * By default, return saved control results and list their paths in `opaqueControls`. Set `controls: 'verify'`
 * to check the branches of successful parallel and map operations. This rejects controls that cannot be checked
 * without reproducing timing or cancellation. Only control logic can advance. Every leaf reads its recorded result.
 * Generator and schema code must keep external effects inside yielded instructions.
 */
export async function check<Definition extends WorkflowDefinition>(
	implementation: WorkflowImplementation<Definition>,
	input: FixtureType,
	options: LimitsType & { readonly ctx: Context; readonly controls?: 'recorded' | 'verify' },
): Promise<Readonly<{ value: WorkflowResult<Definition>; matched: number; opaqueControls: readonly string[] }>> {
	const fixture = freeze(input, options);
	if (
		fixture.definition.id !== implementation.definition.id ||
		fixture.definition.version !== implementation.definition.version
	) throw new ReplayCheckError('definition');
	if (fixture.format === 1) throw new ReplayCheckError('legacy');
	const positions = new Map<string, number>();
	const order = new Map<string, number>();
	for (const entry of fixture.history.entries) {
		const parent = scope(entry.path);
		const index = positions.get(parent) ?? 0;
		order.set(entry.path, index);
		positions.set(parent, index + 1);
	}
	positions.clear();
	const entries = new Map(fixture.history.entries.map((entry) => [entry.path, entry]));
	const visited = new Set<string>(), opaqueControls: string[] = [];
	// A branch can catch an instruction failure. A caught mismatch must still fail the check.
	let mismatch: ReplayError | ReplayCheckError | undefined;
	function reject(error: ReplayError | ReplayCheckError): never {
		mismatch ??= error;
		throw error;
	}
	const records: History = {
		async schedule(input) {
			const entry = entries.get(input.path);
			if (entry === undefined) reject(new ReplayCheckError('missing', input.path));
			const parent = scope(input.path);
			const index = positions.get(parent) ?? 0;
			if (order.get(input.path) !== index) reject(new ReplayCheckError('order', input.path));
			positions.set(parent, index + 1);
			if (entry.fingerprint !== input.identity.fingerprint) {
				reject(
					new ReplayError(
						input.ctx.runId,
						input.path,
						entry.fingerprint,
						input.identity.fingerprint,
					),
				);
			}
			visited.add(input.path);
			const saved = entry.completion!;
			if (input.instruction.category !== 'control') return await input.decode(saved);
			if (options.controls !== 'verify') {
				opaqueControls.push(input.path);
				return await input.decode(saved);
			}
			if (saved.type !== 'success' || (input.instruction.type !== 'parallel' && input.instruction.type !== 'map')) {
				reject(new ReplayCheckError('opaque', input.path));
			}
			const actual = await input.next();
			if (mismatch) throw mismatch;
			if (actual.type !== 'success') reject(new ReplayCheckError('result', input.path));
			const limits = { maximumBytes: options.maximumBytes, maximumStringCodeUnits: options.maximumBytes };
			if (json.stringify(await input.encode(actual), limits) !== json.stringify(saved, limits)) {
				reject(new ReplayCheckError('result', input.path));
			}
			return await input.decode(saved);
		},
		async close() {},
		async [Symbol.asyncDispose]() {},
	};
	await using scheduler = workflow.scheduler({ history: records });
	await using ctx = await workflow.context({
		definition: implementation.definition,
		input: fixture.input.kind === 'undefined' ? undefined : fixture.input.value,
		runId: fixture.history.runId,
		ctx: options.ctx,
	});
	let value: WorkflowResult<Definition>;
	try {
		value = await workflow.run({ ctx, implementation, scheduler });
	} catch (error) {
		// The interpreter wraps scheduler defects. Unwrap only our documented mismatch categories;
		// cleanup failures and unrelated application/codec errors retain their production error boundary.
		if (
			error instanceof workflow.FaultError &&
			(error.fault instanceof ReplayError || error.fault instanceof ReplayCheckError)
		) throw error.fault;
		throw error;
	}
	if (mismatch) throw mismatch;
	for (const entry of fixture.history.entries) {
		if (!visited.has(entry.path) && !opaqueControls.some((parent) => entry.path.startsWith(parent + '/'))) {
			throw new ReplayCheckError('extra', entry.path);
		}
	}
	const output = durable.value(await codec.write(implementation.definition.result, value), 'workflow result');
	const bounds = { maximumBytes: options.maximumBytes, maximumStringCodeUnits: options.maximumBytes };
	if (json.stringify(output, bounds) !== json.stringify(fixture.result, bounds)) throw new ReplayCheckError('result');
	return Object.freeze({ value, matched: visited.size, opaqueControls: Object.freeze(opaqueControls) });
}
