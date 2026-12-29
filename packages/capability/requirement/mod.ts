/**
 * Record what an operation needs before asking application policy whether it may proceed.
 * A requirement is a declaration, such as the export feature needed by a report. Its family
 * lets the host check related rules together. Use a handler for one exact declaration
 * and an interpreter when a provider evaluates an entire family in a batch.
 *
 * A scope borrows its caller's lifetime. Call check before the protected operation.
 * A missing handler rejects the check. Creating a scope alone grants no access.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as requirement from '@okikio/capability/requirement';
 * const Feature = Object.freeze({ kind: 'entitlement', id: 'export.csv' });
 * const NeedsExport = requirement.define({ family: 'entitlement', action: 'require', definition: Feature });
 * await using owner = context.create({ id: 'export' });
 * const features = new Set(['export.csv']);
 * const allowed = requirement.handler(NeedsExport, (_ctx, rule) => features.has(rule.definition.id));
 * const ctx = requirement.scope(owner, requirement.handlers(allowed));
 * await ctx.check(NeedsExport);
 * console.log('Export allowed');
 * ```
 *
 * @module
 */
import { compose, is } from './definition.ts';
export { catalog, compose, define, document, family, is } from './definition.ts';
import * as context from '@okikio/context';
import type {
	RequirementContext,
	RequirementDefinition,
	RequirementHandler,
	RequirementInput,
	RequirementInterpreter,
	RequirementRuntime,
	RequirementScopeOptions,
} from './types.ts';

/** The host has no check for this family or for one of its declarations. */
export class UnsupportedRequirementError extends Error {
	/** Stable requirement family that the current host cannot interpret. */
	readonly family: string;
	/** Active requirements that require an explicit interpreter or ignore policy. */
	readonly requirements: readonly RequirementDefinition[];

	/** Create one fail-closed error for an active family with no configured policy. */
	constructor(family: string, requirements: readonly RequirementDefinition[]) {
		super(`Active requirement family ${JSON.stringify(family)} has no configured check for one or more declarations.`);
		this.name = 'UnsupportedRequirementError';
		this.family = family;
		this.requirements = requirements;
	}
}

/** A check ran and declined the request. Errors thrown by the provider propagate separately. */
export class RequirementDeniedError extends Error {
	/** The declaration whose decision stopped the operation. */
	readonly requirement: RequirementDefinition;

	/** Record which declaration failed without retaining the request. */
	constructor(requirement: RequirementDefinition) {
		super('Requirement denied: ' + requirement.id);
		this.name = 'RequirementDeniedError';
		this.requirement = requirement;
	}
}

/** Bind a yes or no decision to a declaration. Read the current caller from ctx on each check.
 * Return false to deny access. Throw when the provider cannot decide. */
export function handler<Entry extends RequirementDefinition>(
	requirement: Entry,
	allows: (ctx: context.Context, entry: Entry) => boolean | Promise<boolean>,
): RequirementHandler<Entry> {
	if (!is(requirement) || typeof allows !== 'function') {
		throw new TypeError('Expected a requirement and a decision function.');
	}
	return Object.freeze({ requirement, allows: (ctx: context.Context) => allows(ctx, requirement) });
}

/** Share checks between requirement.scope and capability.scope. Each declaration has one
 * handler. A check for one action never grants another action in the same family. */
export function handlers(...entries: readonly RequirementHandler[]): RequirementScopeOptions {
	const families = new Map<string, Map<RequirementDefinition, RequirementHandler>>();
	for (const entry of entries) {
		const { requirement } = entry;
		if (!is(requirement) || typeof entry.allows !== 'function') throw new TypeError('Expected a requirement handler.');
		const checks = families.get(requirement.family) ?? new Map<RequirementDefinition, RequirementHandler>();
		if (checks.has(requirement)) throw new TypeError('Duplicate requirement handler: ' + requirement.id);
		checks.set(requirement, entry);
		families.set(requirement.family, checks);
	}
	const interpreters = Object.fromEntries([...families].map(([family, checks]) => [family, new ExactChecks(checks)]));
	return Object.freeze({ interpreters: Object.freeze(interpreters) });
}

/** Match by object identity so a copy with the same ID cannot borrow another rule's decision. */
class ExactChecks implements RequirementInterpreter {
	readonly #checks: ReadonlyMap<RequirementDefinition, RequirementHandler>;

	constructor(checks: ReadonlyMap<RequirementDefinition, RequirementHandler>) {
		this.#checks = checks;
		Object.freeze(this);
	}

	/** Copy this family's bindings into a derived view without copying any decisions. */
	entries(): Iterable<RequirementHandler> {
		return this.#checks.values();
	}

	/** Inspection must not call a provider or grant access. */
	supports(entries: readonly RequirementDefinition[]): boolean {
		return entries.every((entry) => this.#checks.has(entry));
	}

	async apply(ctx: context.Context, entries: readonly RequirementDefinition[]): Promise<void> {
		for (const entry of entries) {
			const check = this.#checks.get(entry);
			if (check === undefined) throw new UnsupportedRequirementError(entry.family, entries);
			const allowed = await check.allows(ctx);
			context.check(ctx);
			if (allowed !== true) throw new RequirementDeniedError(entry);
		}
	}
}

/**
 * Extend one view with additional checks. A sibling view retains its original rules.
 * Never replace a provider that owns an entire family or overwrite an existing check.
 */
export function add<Base extends context.Context>(
	ctx: Base,
	...entries: readonly RequirementHandler[]
): RequirementContext<Base> {
	const state = runtime(ctx);
	const previous: RequirementHandler[] = [];
	const families = new Set(entries.map((entry) => entry.requirement.family));
	for (const family of families) {
		const current = configured(state, family);
		if (current === undefined) continue;
		if (!(current instanceof ExactChecks)) throw new TypeError('A provider already checks the family ' + family);
		previous.push(...current.entries());
	}
	const added = handlers(...previous, ...entries);
	return scope(ctx, { interpreters: { ...state.interpreters, ...added.interpreters }, unknown: state.unknown });
}

// The marker describes the operation only. Attaching it to a view supplies
// that request's interpreters, including overrides made by later extensions.
const checkMethod = context.method(check);

/**
 * Create a borrowed requirement-aware view of an existing execution context.
 *
 * Unknown active families reject by default. A test or intentionally permissive
 * host must opt in to `unknown: 'ignore'`; omission never silently disables a
 * production requirement family. Omitting options preserves an existing
 * requirement view. Call view.check(rule) to check the rules of the current view.
 */
export function scope<Base extends import('@okikio/context').Context>(
	ctx: Base,
	options?: RequirementScopeOptions,
): RequirementContext<Base>;
/** Install the runtime on any request. The public overload keeps the caller's extra fields. */
export function scope(ctx: import('@okikio/context').Context, options?: RequirementScopeOptions): RequirementContext {
	const selected = options ?? runtime(ctx);
	const configured: RequirementRuntime = Object.freeze({
		interpreters: Object.freeze({ ...(selected.interpreters ?? {}) }),
		unknown: selected.unknown ?? 'reject',
	});
	const capabilities = { requirements: configured, check: checkMethod };
	return context.view(ctx, capabilities);
}

/**
 * Attach runtime views supplied by configured requirement-family interpreters.
 *
 * Prepare family-specific views for later checks. For example, a permission
 * interpreter can put its checker on the context before a report runs.
 * Use check() when the report reaches the operation that requires permission.
 */
export function attach<Base extends import('@okikio/context').Context>(ctx: Base, input: RequirementInput): Base {
	let current: import('@okikio/context').Context = ctx;
	const state = runtime(ctx);
	const groups = group(compose(input));
	for (const [familyName, entries] of groups) {
		const interpreter = configured(state, familyName);
		if (interpreter?.scope === undefined) continue;
		current = interpreter.scope(current, entries);
	}
	return current as Base;
}

/**
 * Check the requirements that gate the operation you are about to run.
 *
 * Families are grouped once, then each configured interpreter receives its
 * authored order. An unknown family follows the scope's explicit policy.
 */
export async function check(ctx: import('@okikio/context').Context, input: RequirementInput): Promise<void> {
	context.check(ctx);
	const entries = compose(input);
	if (entries.length === 0) return;
	const state = runtime(ctx);

	for (const [familyName, familyEntries] of group(entries)) {
		await activate(ctx, familyName, familyEntries, state);
	}
	context.check(ctx);
}

/** One family outcome contains only public declaration identity and redacted status. */
export interface ExplanationType {
	/** Stable family owning these requirement semantics. */
	readonly family: string;
	/** Authored requirement identities, deduplicated by ordinary compose(). */
	readonly requirements: readonly string[];
	/** Configured is metadata only; allowed means this explicit apply completed, never a reusable grant. */
	readonly outcome: 'configured' | 'allowed' | 'denied' | 'fault' | 'unsupported' | 'ignored' | 'unreached';
}
/** Explain a finite already-composed declaration set; inspection never invokes an interpreter. */
export interface ExplainOptions {
	/** Maximum input entries checked before composition or interpreter calls. */
	readonly maximumRequirements: number;
	/** apply activates real requirements and can have side effects. inspect reads configuration only. */
	readonly mode: 'inspect' | 'apply';
	/** Recognize the owning family's expected denial. By default only RequirementDeniedError counts as a denial. */
	readonly denied?: (error: unknown, family: string) => boolean;
}

/**
 * Inspect configured enforcement or explicitly apply requirements with redacted outcome evidence.
 * Apply mode uses the same grouped activation as check(), stops after the first rejection and marks
 * later families unreached. Supply a classifier for custom denials; error text is never
 * guessed or retained. Cancellation and classifier defects propagate. Reports are snapshots, not
 * authorization, retry instructions or proof of future operation success. Pass a flat declaration
 * array so its bound is meaningful before normalization; compose catalogs at their trusted owner.
 */
export async function explain(
	ctx: context.Context,
	input: readonly RequirementDefinition[],
	options: ExplainOptions,
): Promise<readonly ExplanationType[]> {
	const { maximumRequirements, mode, denied } = options;
	if (
		!Number.isSafeInteger(maximumRequirements) || maximumRequirements < 0 || input.length > maximumRequirements ||
		!['inspect', 'apply'].includes(mode) || (denied !== undefined && typeof denied !== 'function')
	) throw new RangeError('Invalid requirement explanation bound or mode.');
	for (const entry of input) if (!is(entry)) throw new TypeError('Explanation requires flat requirement definitions.');
	context.check(ctx);
	const state = runtime(ctx);
	const output: ExplanationType[] = [];
	let stopped = false;
	for (const [family, entries] of group(compose(input))) {
		context.check(ctx);
		let outcome: ExplanationType['outcome'];
		const interpreter = configured(state, family);
		if (stopped) outcome = 'unreached';
		else if (interpreter === undefined) {
			outcome = state.unknown === 'ignore' ? 'ignored' : 'unsupported';
			if (mode === 'apply' && outcome === 'unsupported') stopped = true;
		} else if (interpreter instanceof ExactChecks && !interpreter.supports(entries)) {
			outcome = 'unsupported';
			if (mode === 'apply') stopped = true;
		} else if (mode === 'inspect') outcome = 'configured';
		else {
			try {
				await activate(ctx, family, entries, state);
				outcome = 'allowed';
			} catch (error) {
				context.check(ctx);
				const rejected = denied?.(error, family) ?? (error instanceof RequirementDeniedError);
				if (typeof rejected !== 'boolean') throw new TypeError('Requirement denial classifier must return boolean.');
				outcome = rejected ? 'denied' : 'fault';
				stopped = true;
			}
		}
		output.push(Object.freeze({ family, requirements: Object.freeze(entries.map((entry) => entry.id)), outcome }));
	}
	context.check(ctx);
	return Object.freeze(output);
}

/** Only own interpreter entries configure a family; Object.prototype names must stay fail-closed. */
function configured(state: RequirementRuntime, family: string): RequirementInterpreter | undefined {
	return Object.hasOwn(state.interpreters, family) ? state.interpreters[family] : undefined;
}

/** Shared activation authority. Both ordinary application and explanation call each active family once. */
async function activate(
	ctx: context.Context,
	family: string,
	entries: readonly RequirementDefinition[],
	state: RequirementRuntime,
): Promise<void> {
	context.check(ctx);
	const interpreter = configured(state, family);
	if (interpreter === undefined) {
		if (state.unknown === 'ignore') return;
		throw new UnsupportedRequirementError(family, Object.freeze([...entries]));
	}
	// Refuse incomplete batches before running any checks, as reported by explain.
	if (interpreter instanceof ExactChecks && !interpreter.supports(entries)) {
		throw new UnsupportedRequirementError(family, entries);
	}
	await interpreter.apply(ctx, Object.freeze([...entries]));
	context.check(ctx);
}

/**
 * Return the requirement runtime attached to a context, or the fail-closed
 * default used by plain contexts.
 *
 * A plain context is valid for work with no active requirements. The first
 * active requirement on such a context rejects rather than silently disabling
 * policy.
 */
function runtime(ctx: import('@okikio/context').Context): RequirementRuntime {
	const candidate = (ctx as import('@okikio/context').Context & { readonly requirements?: unknown }).requirements;
	if (candidate === undefined) return Object.freeze({ interpreters: Object.freeze({}), unknown: 'reject' });
	if (typeof candidate !== 'object' || candidate === null) {
		throw new TypeError('Context requirements runtime is invalid.');
	}
	const value = candidate as Partial<RequirementRuntime>;
	if (typeof value.interpreters !== 'object' || value.interpreters === null) {
		throw new TypeError('Context requirement interpreters must be an object.');
	}
	if (value.unknown !== 'reject' && value.unknown !== 'ignore') {
		throw new TypeError('Context requirement unknown policy must be reject or ignore.');
	}
	return value as RequirementRuntime;
}

/** Group authored requirements by family while preserving first-family and entry order. */
function group(input: readonly RequirementDefinition[]): ReadonlyMap<string, readonly RequirementDefinition[]> {
	const grouped = new Map<string, RequirementDefinition[]>();
	for (const entry of input) {
		const values = grouped.get(entry.family);
		if (values === undefined) grouped.set(entry.family, [entry]);
		else values.push(entry);
	}
	return new Map([...grouped].map(([familyName, values]) => [familyName, Object.freeze(values)] as const));
}

export type {
	RequirementCatalog,
	RequirementCatalogOptions,
	RequirementContext,
	RequirementDefinition,
	RequirementDocument,
	RequirementHandler,
	RequirementInput,
	RequirementInterpreter,
	RequirementOptions,
	RequirementPathType,
	RequirementRuntime,
	RequirementScopeOptions,
	UnknownRequirementPolicyType,
} from './types.ts';

/**
 * Add the views supplied by the registered requirement families to a context.
 *
 * @deprecated Use {@link attach} for the same operation.
 */
export const bind: typeof attach = attach;

/**
 * Check requirements and reject before the caller starts protected work if a check fails.
 *
 * @deprecated Use {@link check} for the same operation.
 */
export const apply: typeof check = check;

/**
 * Attach the requirement families’ views to the supplied context.
 *
 * @deprecated Use {@link attach}.
 */
export const attachViews: typeof attach = attach;

/**
 * Wait for the active requirement families to accept the work.
 *
 * @deprecated Use {@link check}.
 */
export const enforce: typeof check = check;
