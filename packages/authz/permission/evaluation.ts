import { decisions } from '../decisions.ts';
import { is as isDeclaredDefinition } from './definition.ts';
import * as contextCore from '@okikio/context';
import * as schema from '@okikio/schema';
import type {
	PermissionCheck,
	PermissionChecker,
	PermissionDecision,
	PermissionDefinition,
	PermissionExpression,
	PermissionExpressionInput,
	PermissionRequest,
	PermissionRuntime,
} from './types.ts';
import {
	MissingPermissionCheckerError,
	PermissionCheckLimitError,
	PermissionDecisionError,
	PermissionEvaluationError,
	UndeclaredPermissionError,
} from './errors.ts';

/** Create one runtime permission leaf after validating target arity. */
function direct<Permission extends PermissionDefinition>(
	definition: Permission,
	target: readonly unknown[],
): PermissionCheck<Permission> {
	assertDefinition(definition);
	const value = target.length === 0 ? undefined : target[0];
	if (definition.target !== undefined && target.length === 0) {
		throw new TypeError(`Permission ${JSON.stringify(definition.id)} requires a target.`);
	}
	if (definition.target === undefined && target.length !== 0) {
		throw new TypeError(`Permission ${JSON.stringify(definition.id)} does not accept a target.`);
	}
	if (target.length > 1) throw new TypeError('Permission checks accept at most one target.');
	return Object.freeze({ kind: 'permission-check', definition, target: value }) as PermissionCheck<Permission>;
}

/** Evaluation plan that points to one validated atomic provider decision. */
interface LeafPlan {
	readonly type: 'leaf';
	readonly index: number;
}

/** Evaluation plan whose children must all allow. */
interface AllPlan {
	readonly type: 'all';
	readonly children: readonly Plan[];
}

/** Evaluation plan where one allowed child is sufficient. */
interface AnyPlan {
	readonly type: 'any';
	readonly children: readonly Plan[];
}

/** Internal normalized expression plan used to recombine one provider batch. */
type Plan = LeafPlan | AllPlan | AnyPlan;

/** Complete intermediate result retained so denial diagnostics use the same decisions as the boolean answer. */
interface Evaluation {
	readonly leaves: readonly PermissionCheck[];
	readonly plans: readonly Plan[];
	readonly requests: readonly PermissionRequest[];
	readonly decisions: readonly PermissionDecision[];
	readonly allowed: readonly boolean[];
}

/**
 * Normalizes, bounds, evaluates, and recombines one logical permission batch.
 *
 * @internal
 */
async function evaluate(
	ctx: import('@okikio/context').Context,
	expressions: readonly PermissionExpression[],
	tolerateFaults = false,
): Promise<Evaluation> {
	contextCore.check(ctx);
	const permissionRuntime = getRuntime(ctx);
	const checker = permissionRuntime.checker;
	if (checker === undefined) throw new MissingPermissionCheckerError();
	assertChecker(checker);

	const leaves: PermissionCheck[] = [];
	const plans = Object.freeze(expressions.map((expression) => plan(expression, leaves)));
	if (leaves.length > checker.maximumChecks) {
		throw new PermissionCheckLimitError(leaves.length, checker.maximumChecks);
	}

	// Finish declaration and schema checks for the entire batch before invoking policy.
	// A malformed late target must not leave a partially evaluated authorization view.
	const declared = new Set(permissionRuntime.permissions);
	const requests: PermissionRequest[] = [];
	for (const leaf of leaves) {
		if (!declared.has(leaf.definition)) throw new UndeclaredPermissionError(leaf.definition);
		requests.push(await normalize(leaf));
	}

	contextCore.check(ctx);
	const returned = await checker.check(ctx, Object.freeze(requests));
	contextCore.check(ctx);
	const decisions = normalizeDecisions(returned, requests.length);
	const allowed = Object.freeze(
		plans.map((entry) =>
			tolerateFaults ? outcome(entry, decisions, leaves).type === 'allowed' : decide(entry, decisions, leaves)
		),
	);
	return Object.freeze({ leaves: Object.freeze(leaves), plans, requests: Object.freeze(requests), decisions, allowed });
}

/** Build a deterministic evaluation tree while preserving every authored atomic check. */
function plan(expression: PermissionExpression, leaves: PermissionCheck[]): Plan {
	assertExpression(expression);
	if (expression.kind === 'permission-check') {
		const index = leaves.length;
		leaves.push(expression);
		return Object.freeze({ type: 'leaf', index });
	}
	const children = Object.freeze(expression.checks.map((child) => plan(child, leaves)));
	return Object.freeze({ type: expression.kind === 'permission-all' ? 'all' : 'any', children });
}

/** Validate one authored target and produce the exact provider request. */
async function normalize<Permission extends PermissionDefinition>(
	check: PermissionCheck<Permission>,
): Promise<PermissionRequest<Permission>> {
	const target = check.definition.target === undefined
		? undefined
		: await schema.parse(check.definition.target, check.target);
	return Object.freeze({ definition: check.definition, target }) as PermissionRequest<Permission>;
}

/** Validate provider output so malformed results can never become authorization answers. */
function normalizeDecisions(input: readonly PermissionDecision[], expected: number): readonly PermissionDecision[] {
	return decisions(input, expected, (message) => new PermissionDecisionError(message));
}

/** Internal result used while resolving one permission expression. */
type PlanOutcome =
	| Readonly<{ readonly type: 'allowed' }>
	| Readonly<{ readonly type: 'denied' }>
	| Readonly<{ readonly type: 'error'; readonly error: PermissionEvaluationError }>;

/** Evaluate one internal expression plan with fail-closed three-state semantics. */
function outcome(
	plan: Plan,
	decisions: readonly PermissionDecision[],
	leaves: readonly PermissionCheck[],
): PlanOutcome {
	if (plan.type === 'leaf') {
		const decision = decisions[plan.index]!;
		if ('error' in decision) {
			return Object.freeze({
				type: 'error',
				error: new PermissionEvaluationError(leaves[plan.index]!.definition, decision.error),
			});
		}
		return Object.freeze({ type: decision.allowed ? 'allowed' : 'denied' });
	}

	// A decisive deny in all(), or allow in any(), outranks a sibling fault.
	// Preserve the first fault only when no explicit decision settles the expression.
	let firstError: PermissionEvaluationError | undefined;
	if (plan.type === 'all') {
		for (const child of plan.children) {
			const childOutcome = outcome(child, decisions, leaves);
			if (childOutcome.type === 'denied') return Object.freeze({ type: 'denied' });
			if (childOutcome.type === 'error') firstError ??= childOutcome.error;
		}
		return firstError === undefined
			? Object.freeze({ type: 'allowed' })
			: Object.freeze({ type: 'error', error: firstError });
	}

	for (const child of plan.children) {
		const childOutcome = outcome(child, decisions, leaves);
		if (childOutcome.type === 'allowed') return Object.freeze({ type: 'allowed' });
		if (childOutcome.type === 'error') firstError ??= childOutcome.error;
	}
	return firstError === undefined
		? Object.freeze({ type: 'denied' })
		: Object.freeze({ type: 'error', error: firstError });
}

/** Resolve one expression outcome to the public boolean contract. */
function decide(plan: Plan, decisions: readonly PermissionDecision[], leaves: readonly PermissionCheck[]): boolean {
	const result = outcome(plan, decisions, leaves);
	if (result.type === 'error') throw result.error;
	return result.type === 'allowed';
}

/** Return the definitions whose atomic decisions explain a denied expression. */
function deniedDefinitions(
	plan: Plan,
	decisions: readonly PermissionDecision[],
	leaves: readonly PermissionCheck[],
): readonly PermissionDefinition[] {
	const denied: PermissionDefinition[] = [];
	collectDenied(plan, decisions, leaves, denied);
	return Object.freeze(denied);
}

/** Collect denied atomic definitions without exposing potentially sensitive target values. */
function collectDenied(
	plan: Plan,
	decisions: readonly PermissionDecision[],
	leaves: readonly PermissionCheck[],
	denied: PermissionDefinition[],
): void {
	const result = outcome(plan, decisions, leaves);
	if (result.type !== 'denied') return;
	if (plan.type === 'leaf') {
		denied.push(leaves[plan.index]!.definition);
		return;
	}
	for (const child of plan.children) collectDenied(child, decisions, leaves, denied);
}

/** Return whether a value is one exact permission definition. */
function isDefinition(value: unknown): value is PermissionDefinition {
	return isDeclaredDefinition(value);
}

/** Validate one permission definition before it enters a runtime expression. */
function assertDefinition(value: PermissionDefinition): void {
	if (!isDefinition(value)) throw new TypeError('Permission expression must reference a permission definition.');
}

/** Validate one runtime expression recursively. */
function assertExpression(value: PermissionExpression): void {
	if (typeof value !== 'object' || value === null) throw new TypeError('Permission expression must be an object.');
	if (value.kind === 'permission-check') {
		assertDefinition(value.definition);
		return;
	}
	if (value.kind !== 'permission-all' && value.kind !== 'permission-any') {
		throw new TypeError('Unknown permission expression kind.');
	}
	if (!Array.isArray(value.checks) || value.checks.length === 0) {
		throw new TypeError(`${value.kind} requires at least one nested permission expression.`);
	}
	for (const child of value.checks) assertExpression(child);
}

/** Normalize expression-builder input while preserving authored order. */
function normalizeExpressions(
	values: readonly PermissionExpressionInput[],
	operation: string,
): readonly PermissionExpression[] {
	if (values.length === 0) throw new TypeError(`${operation} requires at least one permission expression.`);
	return Object.freeze(values.map((value) => {
		const expression = toExpression(value);
		assertExpression(expression);
		return expression;
	}));
}

/** Convert one targetless definition or existing expression to a runtime expression. */
function toExpression(value: PermissionExpressionInput): PermissionExpression {
	return isDefinition(value) ? direct(value, []) : value;
}

/** Resolve permission runtime state from a composed execution-context view. */
function getRuntime(ctx: import('@okikio/context').Context): PermissionRuntime {
	const runtime = (ctx as import('@okikio/context').Context & { readonly permissions?: unknown }).permissions;
	if (
		typeof runtime !== 'object' || runtime === null ||
		!Array.isArray((runtime as Partial<PermissionRuntime>).permissions)
	) {
		throw new MissingPermissionCheckerError();
	}
	return runtime as PermissionRuntime;
}

/** Validate an evaluator's explicit logical batch bound. */
function assertChecker(checker: PermissionChecker): void {
	if (!Number.isSafeInteger(checker.maximumChecks) || checker.maximumChecks < 1) {
		throw new TypeError('Permission evaluator maximumChecks must be a positive safe integer.');
	}
	if (typeof checker.check !== 'function') throw new TypeError('Permission evaluator must provide check().');
}
export {
	assertChecker,
	deniedDefinitions,
	direct,
	evaluate,
	isDefinition,
	normalizeExpressions,
	outcome,
	type Plan,
	toExpression,
};
