/**
 * Ask whether an actor may perform an action on a particular object. The application
 * supplies the policy evaluator; this module validates the question and its answer.
 * Exact declaration identity keeps independently authored same-name actions distinct.
 *
 * Start with one target, then combine independent questions with all()/any().
 * Declare reachable permissions at the application boundary and check the current
 * target before protected work. A declaration alone grants no access.
 *
 * The example permits only a public asset. It supplies no authentication or
 * complete gallery policy; unknown or undeclared definitions fail closed.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as permission from '@okikio/authz/permission';
 * import * as schema from '@okikio/schema';
 * const TargetSchema = schema.object({ id: schema.string() });
 * const Read = permission.define({ id: 'asset.read', target: TargetSchema });
 * await using owner = context.create({ id: 'reader' });
 * const canRead = permission.handler(Read, (_ctx, photo) => photo.id === 'public');
 * const ctx = permission.scope(owner, canRead);
 * console.log(await permission.check(ctx, Read, { id: 'public' }));
 * console.log(await permission.check(ctx, Read, { id: 'private' }));
 * ```
 *
 * @module
 */
import { is as isDeclaredDefinition } from './definition.ts';
import * as catalogCore from '@okikio/collection/catalog';
import * as contextCore from '@okikio/context';
import type {
	PermissionAll,
	PermissionAny,
	PermissionCheck,
	PermissionChecker,
	PermissionContext,
	PermissionDefinition,
	PermissionExpression,
	PermissionExpressionInput,
	PermissionRequest,
	PermissionRequirement,
	PermissionRuntime,
	PermissionScopeOptions,
	PermissionTargetArguments,
} from './types.ts';
import { PermissionDeniedError } from './errors.ts';
import {
	assertChecker,
	deniedDefinitions,
	direct,
	evaluate,
	isDefinition,
	normalizeExpressions,
	outcome,
	type Plan,
	toExpression,
} from './evaluation.ts';

export { catalog, compose, define, get, has, ids, is, require, requirements, select } from './definition.ts';

/**
 * Adapt one permission checker to the generic active-requirement runtime.
 *
 * Targetless permission requirements are admission checks. Target-bearing
 * permissions only declare that later runtime checks are possible because no
 * concrete target exists at definition admission time.
 */
export function interpreter(
	checker?: PermissionChecker,
): import('@okikio/capability/requirement').RequirementInterpreter<PermissionRequirement> {
	if (checker !== undefined) assertChecker(checker);
	return Object.freeze({
		/** Keep the same checker when binding a declared subset; never inherit a prior allow/deny decision. */
		scope(ctx: import('@okikio/context').Context, requirements: readonly PermissionRequirement[]) {
			const definitions = definitionsOf(requirements);
			// Resource borrowing may bind an active subset of an already-declared
			// graph. Reuse only the exact evaluator and declaration identities;
			// adding authority or replacing its evaluator still follows scope()'s
			// existing replacement guard. No provider decision is reused here.
			const existing: unknown = Object.getOwnPropertyDescriptor(ctx, 'permissions')?.value;
			if (typeof existing === 'object' && existing !== null) {
				const runtime = existing as Partial<PermissionRuntime>;
				if (
					runtime.checker === checker && Array.isArray(runtime.permissions) &&
					definitions.every((definition) => runtime.permissions!.includes(definition))
				) return ctx;
			}
			return scope(ctx, {
				permissions: definitions,
				...(checker === undefined ? {} : { checker }),
			});
		},
		/** Enforce targetless declarations at admission; target-aware checks need the operation's actual target. */
		async apply(ctx: import('@okikio/context').Context, requirements: readonly PermissionRequirement[]) {
			const definitions = definitionsOf(requirements).filter(
				(definition): definition is PermissionDefinition<string, undefined> => definition.target === undefined,
			);
			if (definitions.length === 0) return;

			// `requirement.attachViews()` installs the family view from the reachable graph
			// before admission. Reusing that view keeps one permission authority on
			// the context and prevents an active subset from replacing declarations
			// that later dynamic checks can still need.
			await assert(ctx, all(...definitions));
		},
	});
}

/** Validate and extract permission definitions; a same-id copy that define() did not create is refused. */
function definitionsOf(requirements: readonly PermissionRequirement[]): readonly PermissionDefinition[] {
	return Object.freeze(requirements.map((entry) => {
		if (entry.family !== 'permission' || entry.action !== 'require' || !isDeclaredDefinition(entry.definition)) {
			throw new TypeError(`Invalid permission requirement ${JSON.stringify(entry.id)}.`);
		}
		return entry.definition;
	}));
}

/**
 * Create an immutable runtime check for one permission and optional target.
 *
 * This function performs no I/O. Target validation occurs when `check()`,
 * `assert()`, or `batch()` evaluates the expression because Standard Schema
 * validation can be asynchronous.
 */
export function on<Permission extends PermissionDefinition>(
	definition: Permission,
	...target: PermissionTargetArguments<Permission>
): PermissionCheck<Permission> {
	return direct(definition, target);
}

/** Require every nested runtime permission expression to be allowed. */
export function all(...checks: readonly PermissionExpressionInput[]): PermissionAll {
	const expressions = normalizeExpressions(checks, 'permission.all');
	return Object.freeze({ kind: 'permission-all', checks: expressions });
}

/** Require at least one nested runtime permission expression to be allowed. */
export function any(...checks: readonly PermissionExpressionInput[]): PermissionAny {
	const expressions = normalizeExpressions(checks, 'permission.any');
	return Object.freeze({ kind: 'permission-any', checks: expressions });
}

/**
 * Bind one action to a decision for a single validated target. The callback can
 * close over the current actor. Use a batch checker for compound questions.
 */
export function handler<Permission extends PermissionDefinition>(
	definition: Permission,
	decide: (
		ctx: contextCore.Context,
		target: import('./types.ts').PermissionTarget<Permission>,
	) => boolean | Promise<boolean>,
): PermissionScopeOptions {
	if (!isDeclaredDefinition(definition) || typeof decide !== 'function') {
		throw new TypeError('Expected a permission and a decision function.');
	}
	const checker: PermissionChecker = {
		maximumChecks: 1,
		async check(ctx, requests) {
			const request = requests[0];
			if (requests.length !== 1 || !request || !matches(request, definition)) {
				throw new TypeError('Expected one matching permission request.');
			}
			const allowed = await decide(ctx, request.target);
			if (typeof allowed !== 'boolean') throw new TypeError('Permission decisions must be boolean.');
			return [{ allowed }];
		},
	};
	return Object.freeze({ permissions: Object.freeze([definition]), checker: Object.freeze(checker) });
}

/**
 * Create an unowned permission-aware view of an existing execution context.
 *
 * The returned scope borrows the parent context, evaluator, and declarations.
 * It does not create cancellation state or own cleanup. Use the existing request
 * Context when one is available; create and dispose an owner only at an operation
 * that does not already have one. `permissions` declares which questions may be
 * asked; the checker still decides each concrete target. A different scope can
 * therefore use the same base context with a different actor-specific evaluator
 * without caching another actor's authority in shared resources.
 */
export function scope<Base extends import('@okikio/context').Context>(
	ctx: Base,
	options: PermissionScopeOptions,
): PermissionContext<Base>;
/** Install the runtime on any request. The public overload keeps the caller's extra fields. */
export function scope(ctx: import('@okikio/context').Context, options: PermissionScopeOptions): PermissionContext {
	if ('permissions' in ctx) throw new TypeError('Permission scope cannot replace an existing permission runtime.');
	const permissions = catalogCore.compose(options.permissions);
	if (options.checker !== undefined) assertChecker(options.checker);
	const runtime = Object.freeze(
		{
			...(options.checker === undefined ? {} : { checker: options.checker }),
			permissions,
		} satisfies PermissionRuntime,
	);
	return contextCore.view(ctx, { permissions: runtime });
}

/** Check one permission expression and return `false` only for an explicit policy denial. */
export function check(ctx: import('@okikio/context').Context, expression: PermissionExpression): Promise<boolean>;
/** Check one permission definition with its schema-inferred optional target. */
export function check<Permission extends PermissionDefinition>(
	ctx: import('@okikio/context').Context,
	definition: Permission,
	...target: PermissionTargetArguments<Permission>
): Promise<boolean>;
/** Execute the normalized overload after preserving provider faults and cancellation as errors. */
export async function check(
	ctx: import('@okikio/context').Context,
	input: PermissionDefinition | PermissionExpression,
	...target: readonly unknown[]
): Promise<boolean> {
	const expression = isDefinition(input) ? direct(input, target) : input;
	const [allowed] = await batch(ctx, [expression]);
	return allowed!;
}

/** Assert one permission expression, throwing `PermissionDeniedError` only for explicit denial. */
export function assert(ctx: import('@okikio/context').Context, expression: PermissionExpression): Promise<void>;
/** Assert one permission definition with its schema-inferred optional target. */
export function assert<Permission extends PermissionDefinition>(
	ctx: import('@okikio/context').Context,
	definition: Permission,
	...target: PermissionTargetArguments<Permission>
): Promise<void>;
/** Execute the assertion overload and convert only a conclusive denial into `PermissionDeniedError`. */
export async function assert(
	ctx: import('@okikio/context').Context,
	input: PermissionDefinition | PermissionExpression,
	...target: readonly unknown[]
): Promise<void> {
	const expression = isDefinition(input) ? direct(input, target) : input;
	const evaluation = await evaluate(ctx, [expression]);
	if (evaluation.allowed[0]) return;
	throw new PermissionDeniedError(deniedDefinitions(evaluation.plans[0]!, evaluation.decisions, evaluation.leaves));
}

/**
 * Evaluate several expressions as one bounded logical permission batch.
 *
 * All atomic leaves are validated first and sent to the evaluator in one call.
 * The evaluator may translate that logical batch into provider-specific chunks,
 * parallel requests, database queries, or local graph evaluation while keeping
 * one consistent authorization view.
 */
export async function batch(
	ctx: import('@okikio/context').Context,
	input: readonly PermissionExpressionInput[],
): Promise<readonly boolean[]> {
	if (input.length === 0) return Object.freeze([]);
	return (await evaluate(ctx, input.map(toExpression))).allowed;
}

export type {
	PermissionAll,
	PermissionAny,
	PermissionCatalog,
	PermissionCheck,
	PermissionChecker,
	PermissionContext,
	PermissionDecision,
	PermissionDefinition,
	PermissionDefinitions,
	PermissionExpression,
	PermissionExpressionInput,
	PermissionIds,
	PermissionOptions,
	PermissionRequest,
	PermissionRequirement,
	PermissionRequirementCatalog,
	PermissionRuntime,
	PermissionScopeOptions,
	PermissionSelection,
	PermissionTarget,
	PermissionTargetArguments,
	PermissionTargetInput,
} from './types.ts';

/** Narrow an already validated provider request by exact definition identity, without parsing its target again. */
export function matches<Permission extends PermissionDefinition>(
	request: PermissionRequest,
	definition: Permission,
): request is PermissionRequest<Permission> {
	return request.definition === definition;
}

/** Safe per-node explanation. Targets, raw provider exceptions and schema inputs are never retained. */
export interface ExplanationType {
	/** Existing all/any precedence is shared with check; a fault is distinct from a policy denial. */
	readonly outcome: 'allowed' | 'denied' | 'fault';
	/** Atomic identity, or conjunction/disjunction. */
	readonly kind: 'permission' | 'all' | 'any';
	/** Authored permission ID for an atomic node. */
	readonly permission?: string;
	/** Exact declaration identity is opt-in because metadata can disclose policy details. */
	readonly definition?: PermissionDefinition;
	/** Provider-authored reason, opt-in and truncated. It may contain protected data. */
	readonly reason?: string;
	/** True when the included reason was truncated by maximumDetailCodeUnits. */
	readonly truncated?: true;
	/** Authored order; this evaluator batches all leaves, so there are no skipped provider checks. */
	readonly children?: readonly ExplanationType[];
}

/**
 * Explain one evaluation without repeating provider calls or including concrete targets.
 * All/any use exactly check's denial/fault precedence. A returned leaf fault appears as fault;
 * checker throws, invalid responses, undeclared checks and cancellation remain terminal exceptions.
 * Node/depth budgets reject before provider evaluation rather than producing a misleading partial verdict.
 */
export async function explain(
	ctx: import('@okikio/context').Context,
	expression: PermissionExpressionInput,
	options: Readonly<{
		/** Maximum expression occurrences, including composite nodes and repeated leaves. */
		readonly maximumNodes: number;
		/** Explicit recursion budget, 1 through 128 inclusive. */
		readonly maximumDepth: number;
		/** Opt into exact definition metadata and provider reasons. */
		readonly details: boolean;
		/** Maximum UTF-16 code units of each included reason, including zero. */
		readonly maximumDetailCodeUnits: number;
	}>,
): Promise<ExplanationType> {
	contextCore.check(ctx);
	if (
		!Number.isSafeInteger(options.maximumNodes) || options.maximumNodes < 1 ||
		!Number.isSafeInteger(options.maximumDepth) || options.maximumDepth < 1 || options.maximumDepth > 128 ||
		!Number.isSafeInteger(options.maximumDetailCodeUnits) || options.maximumDetailCodeUnits < 0 ||
		typeof options.details !== 'boolean'
	) throw new RangeError('Invalid permission explanation budgets or detail policy.');
	const root: PermissionExpression = isDefinition(expression) ? direct(expression, []) : expression;
	// Bound iterative preflight before the existing recursive planner touches untrusted expression depth.
	const pending = [{ expression: root, depth: 1 }];
	let count = 0;
	while (pending.length > 0) {
		const entry = pending.pop()!;
		if (++count > options.maximumNodes || entry.depth > options.maximumDepth) {
			throw new RangeError('Permission explanation exceeds its expression budget.');
		}
		if (entry.expression.kind === 'permission-check') continue;
		if (!Array.isArray(entry.expression.checks)) throw new TypeError('Permission expression requires child checks.');
		if (count + pending.length + entry.expression.checks.length > options.maximumNodes) {
			throw new RangeError('Permission explanation exceeds maximumNodes.');
		}
		for (const child of entry.expression.checks) pending.push({ expression: child, depth: entry.depth + 1 });
	}
	const result = await evaluate(ctx, [root], true);
	/** Serialize only normalized decision categories; no raw fault or validated target enters this tree. */
	const project = (entry: Plan): ExplanationType => {
		const selected = outcome(entry, result.decisions, result.leaves);
		const state = selected.type === 'error' ? 'fault' : selected.type;
		if (entry.type !== 'leaf') {
			return Object.freeze({ kind: entry.type, outcome: state, children: Object.freeze(entry.children.map(project)) });
		}
		const definition = result.leaves[entry.index]!.definition;
		const decision = result.decisions[entry.index]!;
		const showReason = options.details && 'reason' in decision;
		const reason = showReason ? decision.reason : undefined;
		return Object.freeze({
			kind: 'permission',
			outcome: state,
			permission: definition.id,
			...(options.details ? { definition } : {}),
			...(reason === undefined ? {} : {
				reason: reason.slice(0, options.maximumDetailCodeUnits),
				...(reason.length > options.maximumDetailCodeUnits ? { truncated: true as const } : {}),
			}),
		});
	};
	return project(result.plans[0]!);
}

export {
	MissingPermissionCheckerError,
	PermissionCheckLimitError,
	PermissionDecisionError,
	PermissionDeniedError,
	PermissionEvaluationError,
	UndeclaredPermissionError,
} from './errors.ts';
