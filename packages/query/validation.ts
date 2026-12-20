import type { StandardSchemaV1 } from '@standard-schema/spec';

/** Validation issue emitted while parsing a collection query. */
export interface QueryIssue extends StandardSchemaV1.Issue {
	/** Stable machine-readable reason for a rejected query or provider capability. */
	readonly code:
		| 'unknown-field'
		| 'unknown-fieldset'
		| 'unknown-operator'
		| 'invalid-value'
		| 'invalid-sort'
		| 'duplicate-sort'
		| 'invalid-limit'
		| 'invalid-offset'
		| 'invalid-page'
		| 'invalid-cursor'
		| 'pagination-conflict'
		| 'unsupported-pagination'
		| 'field-selection-conflict'
		| 'too-many-parameters'
		| 'too-many-filter-values'
		| 'too-many-selected-fields'
		| 'value-too-long'
		| 'too-many-filters'
		| 'too-many-sorts'
		| 'sorting-disabled'
		| 'selection-disabled'
		| 'invalid-expression'
		| 'unsupported-expression'
		| 'expression-too-deep'
		| 'too-many-siblings'
		| 'invalid-input';
}

/** Non-throwing query parse result. */
export type QueryParseResult<Value> =
	| Readonly<{ readonly success: true; readonly value: Value }>
	| Readonly<{ readonly success: false; readonly issues: readonly QueryIssue[] }>;

const parameterNamePattern = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/** Error thrown by `QueryDefinition.parse()`. */
export class QueryValidationError extends Error {
	/** Structured rejection details; branch on their codes or paths rather than explanation wording. */
	readonly issues: readonly QueryIssue[];

	/** Retain a stable issue list while joining human-readable messages for an ordinary thrown Error. */
	constructor(issues: readonly QueryIssue[]) {
		super(issues.map((entry) => entry.message).join('; '));
		this.name = 'QueryValidationError';
		this.issues = Object.freeze([...issues]);
	}
}

/**
 * Create one immutable query-validation issue with an optional source path.
 *
 * @internal
 */
export function issue(code: QueryIssue['code'], message: string, path: readonly PropertyKey[]): QueryIssue {
	return Object.freeze({ code, message, ...(path.length > 0 ? { path } : {}) });
}

/**
 * Snapshot accumulated issues into the nonthrowing parse result; no partial query value escapes.
 *
 * @internal
 */
export function failure(issues: readonly QueryIssue[]): QueryParseResult<never> {
	return Object.freeze({ success: false, issues: Object.freeze([...issues]) });
}

/**
 * Require integral nonnegative or positive policy counts; counts must fit safe-integer arithmetic.
 *
 * @internal
 */
export function assertPositiveInteger(value: number, name: string, allowZero = false): void {
	if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
		throw new TypeError(`${name} must be ${allowZero ? 'a non-negative' : 'a positive'} integer.`);
	}
}

/**
 * Reject parameter names that could collide with bracket syntax in the public URL grammar.
 *
 * @internal
 */
export function assertParameterName(value: string): void {
	if (!parameterNamePattern.test(value)) throw new TypeError(`Invalid query parameter name ${JSON.stringify(value)}.`);
}
