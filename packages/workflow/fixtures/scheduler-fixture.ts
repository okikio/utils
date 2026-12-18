import * as codecs from '@okikio/schema/codec';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import * as context from '@okikio/context';
import * as activityDispatch from '../dispatch.ts';
import * as workflow from '../mod.ts';

/** Creates a minimal Standard Schema contract for Scheduler integration tests. */
function schema<Output>(validate: (value: unknown) => Output): StandardSchemaV1<unknown, Output> {
	return Object.freeze({
		'~standard': Object.freeze({
			version: 1,
			vendor: 'scheduler-test',
			validate(value: unknown) {
				try {
					return { value: validate(value) };
				} catch (error) {
					return { issues: [{ message: error instanceof Error ? error.message : String(error) }] };
				}
			},
		}),
	});
}

/** Accept arbitrary values while testing scheduling independently of payload validation. */
const AnySchema = schema((value) => value);

/** Restrict scheduler fixture payloads to text. */
const StringSchema = schema((value) => {
	if (typeof value !== 'string') throw new TypeError('Expected a string.');
	return value;
});

/** Builds one exact engine reference used by the workflow-only Scheduler tests. */
function engine(id: string): workflow.EngineReference {
	return Object.freeze({ kind: 'activity-engine', id });
}

/** Builds one placement from ordered engine choices without depending on @okikio/activity. */
function placement(
	...choices: readonly Readonly<
		{ readonly engine: workflow.EngineReference; readonly mode: workflow.EngineChoiceModeType }
	>[]
): workflow.EnginePlacementReference {
	return Object.freeze({
		kind: 'activity-engine-placement',
		choices: Object.freeze(choices.map((choice) =>
			Object.freeze({
				kind: 'activity-engine-choice' as const,
				engine: choice.engine,
				mode: choice.mode,
			})
		)),
	});
}

/** Builds one activity reference with exact placement and optional retry policy. */
function activity(
	id: string,
	placement: workflow.EnginePlacementReference,
	resiliency: readonly import('@okikio/capability/resilience').ResiliencePolicy[] = [],
): workflow.ActivityReference {
	return Object.freeze({
		kind: 'activity',
		id,
		version: '1',
		input: codecs.identity(AnySchema),
		result: codecs.identity(AnySchema),
		failures: Object.freeze([]),
		requirements: Object.freeze([]),
		placement: placement,
		resilience: Object.freeze([...resiliency]),
	});
}

/** Creates one workflow context and implementation around the supplied generator. */
async function program<Result>(
	parent: context.Context,
	activityDefinition: workflow.ActivityReference,
	run: (ctx: workflow.WorkflowContext) => workflow.WorkflowProgram<Result>,
	result: StandardSchemaV1<unknown, Result> = AnySchema as StandardSchemaV1<unknown, Result>,
) {
	const definition = workflow.define({
		id: `scheduler-test.${activityDefinition.id}`,
		version: '1',
		input: codecs.identity(AnySchema),
		result: codecs.identity(result),
		activities: [activityDefinition],
	});
	const implementation = workflow.implement(definition, run as never);
	const ctx = await workflow.context({ definition, runId: crypto.randomUUID(), input: {}, ctx: parent });
	return { definition, implementation, ctx };
}

/** Deferred synchronization point used to observe Scheduler capacity without timing assumptions. */
function deferred<Value = void>() {
	let resolve!: (value: Value | PromiseLike<Value>) => void;
	const promise = new Promise<Value>((done) => resolve = done);
	return Object.freeze({ promise, resolve });
}

/**
 * Wraps the memory queue with structured-clone checks at its persistence seam.
 *
 * The wrapper models the minimum constraint a database or remote queue imposes:
 * Scheduler job input and terminal output must not retain schemas, functions,
 * failure definitions, or other live objects.
 */
function cloneDispatch() {
	const base = activityDispatch.memory();
	return Object.freeze(
		{
			...base,
			async add(ctx: context.Context, input: workflow.ActivityJobType, options: workflow.ActivityAddOptions) {
				return await base.add(ctx, structuredClone(input), options);
			},
			async complete(ctx: context.Context, claim: workflow.ActivityClaimType, output: workflow.ActivityJobResultType) {
				await base.complete(ctx, claim, structuredClone(output));
			},
		} satisfies workflow.ActivityDispatch,
	);
}
export { activity, AnySchema, cloneDispatch, deferred, engine, placement, program, schema, StringSchema };
