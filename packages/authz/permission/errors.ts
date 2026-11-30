import type { PermissionDefinition } from './types.ts';

/** Error raised when runtime code checks a permission that was not declared by the execution scope. */
export class UndeclaredPermissionError extends Error {
	/** Exact declared contract object; an independently authored same-name object is not the same declaration. */
	readonly definition: PermissionDefinition;

	/** Retain the exact undeclared action so diagnostics do not reconstruct authority from its ID. */
	constructor(definition: PermissionDefinition) {
		super(`Permission ${JSON.stringify(definition.id)} is not declared by this execution scope.`);
		this.name = 'UndeclaredPermissionError';
		this.definition = definition;
	}
}

/** Error raised when runtime code attempts a permission check without an evaluator. */
export class MissingPermissionCheckerError extends Error {
	/** Refuse evaluation when no application policy owns the answer. */
	constructor() {
		super('Permission checks require an explicit permission evaluator for this execution scope.');
		this.name = 'MissingPermissionCheckerError';
	}
}

/** Error raised when a logical permission batch exceeds the evaluator's explicit limit. */
export class PermissionCheckLimitError extends RangeError {
	/** Number of atomic action/target questions in the rejected logical batch. */
	readonly count: number;
	/** Largest atomic-check batch accepted by this evaluator, independent of its transport chunk size. */
	readonly maximum: number;

	/** Record the attempted atomic-check count and the evaluator limit that refused it. */
	constructor(count: number, maximum: number) {
		super(`Permission check batch contains ${count} atomic checks; the configured maximum is ${maximum}.`);
		this.name = 'PermissionCheckLimitError';
		this.count = count;
		this.maximum = maximum;
	}
}

/** Error raised when a permission evaluator violates the ordered batch result contract. */
export class PermissionDecisionError extends Error {
	/** Report malformed provider output separately from an ordinary access denial. */
	constructor(message: string) {
		super(message);
		this.name = 'PermissionDecisionError';
	}
}

/** Error raised when one atomic permission decision could not be evaluated. */
export class PermissionEvaluationError extends Error {
	/** Exact declared contract object; an independently authored same-name object is not the same declaration. */
	readonly definition: PermissionDefinition;

	/** Attach the original provider fault to the exact action whose decision failed. */
	constructor(definition: PermissionDefinition, cause: unknown) {
		super(`Permission ${JSON.stringify(definition.id)} could not be evaluated.`, { cause });
		this.name = 'PermissionEvaluationError';
		this.definition = definition;
	}
}

/** Error raised by `assert()` only when the evaluator explicitly denies the permission expression. */
export class PermissionDeniedError extends Error {
	/** Exact permission definitions explicitly denied by the evaluator. */
	readonly denied: readonly PermissionDefinition[];

	/** Retain denied declarations without retaining protected target values. */
	constructor(denied: readonly PermissionDefinition[]) {
		const ids = [...new Set(denied.map((definition) => definition.id))];
		super(
			ids.length === 0
				? 'Permission was denied.'
				: `Permission was denied for ${ids.map((id) => JSON.stringify(id)).join(', ')}.`,
		);
		this.name = 'PermissionDeniedError';
		this.denied = Object.freeze([...new Set(denied)]);
	}
}
