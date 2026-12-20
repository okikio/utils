/** Explicit adapter capabilities for the complete portable selection contract. @module */
import type { QueryAdapterIssue } from '../description/adapter.ts';
import { structuredValues } from '../description/semantics.ts';
import type { QueryOperatorName } from '../operators.ts';
import { state } from './state.ts';
import type {
	CollectionOperator,
	SelectionAdapterResult,
	SelectionCapabilities,
	SelectionRequirements,
	SelectionSource,
} from './types.ts';

/** The reference evaluator implements these exact operations and truth semantics. */
export const capabilities: SelectionCapabilities = Object.freeze({
	operators: Object.freeze(
		[
			'eq',
			'ne',
			'gt',
			'gte',
			'lt',
			'lte',
			'between',
			'in',
			'nin',
			'contains',
			'icontains',
			'startsWith',
			'endsWith',
			'isNull',
			'isNotNull',
			'exists',
			'isMissing',
		] as const,
	),
	expressions: Object.freeze(['all', 'any', 'not'] as const),
	structuredValues: true,
	paths: true,
	collections: Object.freeze(['some', 'every', 'none'] as const),
	unknown: true,
});

/** Collect all enabled semantics, including every declared child selection. */
export function requirements(definition: SelectionSource): SelectionRequirements {
	const operators = new Set<QueryOperatorName>();
	const expressions = new Set<'all' | 'any' | 'not'>();
	const collections = new Set<CollectionOperator>();
	const seen = new Set<SelectionSource>();
	let structured = false;
	let paths = false;
	/** Shared child definitions need one capability visit, not one per reference. */
	function visit(scope: SelectionSource): void {
		if (seen.has(scope)) return;
		seen.add(scope);
		for (const entries of Object.values(scope.filters)) {
			for (const operator of entries ?? []) operators.add(operator.name);
		}
		for (const expression of scope.expressions) expressions.add(expression);
		structured ||= structuredValues(scope.fields, scope.filters);
		paths ||= Object.values(scope.fields).some((field) => field.path !== undefined);
		for (const [name, collection] of Object.entries(state(scope).collections)) {
			for (const operator of ['some', 'every', 'none'] as const) collections.add(operator);
			paths ||= collection.path.length !== 1 || collection.path[0] !== name;
			visit(collection.selection);
		}
	}
	visit(definition);
	return Object.freeze({
		operators: Object.freeze([...operators]),
		expressions: Object.freeze([...expressions]),
		structuredValues: structured,
		paths,
		collections: Object.freeze([...collections]),
		unknown: true,
	});
}

/** Reject unsupported semantics before a provider processes a selection. */
export function validateAdapter(definition: SelectionSource, supported: SelectionCapabilities): SelectionAdapterResult {
	const required = requirements(definition);
	const issues: QueryAdapterIssue[] = [];
	for (const operator of required.operators) {
		if (!supported.operators.includes(operator)) {
			issues.push({ code: 'unsupported-operator', message: `Adapter does not support ${operator}.` });
		}
	}
	for (const expression of required.expressions) {
		if (!(supported.expressions ?? ['all']).includes(expression)) {
			issues.push({ code: 'unsupported-expression', message: `Adapter does not support ${expression}.` });
		}
	}
	for (const operator of required.collections) {
		if (!(supported.collections ?? []).includes(operator)) {
			issues.push({ code: 'unsupported-collection', message: `Adapter does not support correlated ${operator}.` });
		}
	}
	if (required.paths && !supported.paths) {
		issues.push({ code: 'unsupported-path', message: 'Adapter does not support explicit own-property paths.' });
	}
	if (required.structuredValues && !supported.structuredValues) {
		issues.push({ code: 'unsupported-structured-values', message: 'Adapter does not support structured operands.' });
	}
	if (!supported.unknown) {
		issues.push({
			code: 'unsupported-unknown',
			message: 'Adapter does not preserve unknown through Boolean expressions.',
		});
	}
	return issues.length === 0 ? Object.freeze({ valid: true, requirements: required }) : Object.freeze({
		valid: false,
		requirements: required,
		issues: Object.freeze(issues.map((entry) => Object.freeze(entry))),
	});
}
