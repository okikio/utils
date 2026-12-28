/** Portable comparisons over one admitted record, including correlated collections. @module */
import type { QueryFilter } from '../filters.ts';
import type { QueryFields } from '../fields.ts';
import type { QueryOperatorName } from '../operators.ts';
import { copyValue, encodeValue } from '../url/value.ts';
import { assertOwned, state } from './state.ts';
import { get, read } from './read.ts';
import type {
	CollectionOperator,
	QueryFieldResult,
	QueryTruth,
	SelectionExpression,
	SelectionSource,
	SelectionValue,
} from './types.ts';

/** A row value is copied before validators run and validated at most once per field. */
interface Cell {
	/** Original presence, including explicit null and undefined. */
	readonly input: QueryFieldResult;
	/** Shared validation result for repeated comparisons of the same field. */
	checked?: Promise<QueryFieldResult>;
}

/** One selection invocation owns the remaining visits for its record and descendants. */
interface VisitBudget {
	/** Every nested collection charges each enclosing invocation before expansion. */
	remaining: number;
}

/** Preflight retains only referenced data and bounded collection slots. */
type Prepared =
	| Readonly<{ kind: 'field'; scope: SelectionSource; condition: QueryFilter<QueryFields>; cell: Cell }>
	| Readonly<{ kind: 'unknown' }>
	| Readonly<{ kind: 'all' | 'any'; children: readonly Prepared[] }>
	| Readonly<{ kind: 'not'; child: Prepared }>
	| Readonly<{ kind: 'collection'; operator: CollectionOperator; children: readonly Prepared[] }>;

/**
 * Evaluate a checked selection against one record. Missing or invalid comparisons
 * return unknown, and only true includes a record. Null equality is null-safe;
 * ordered and text comparisons with null remain unknown. Strings use code-unit
 * equality/order and locale-independent lowercasing for icontains.
 *
 * All referenced data is copied before asynchronous validation. Ordinary getters
 * and inherited fields are never read. Collection visits share one finite budget;
 * exhaustion throws RangeError rather than publishing a partial answer.
 * Validator exceptions propagate. A rejected field validation yields unknown.
 */
export async function evaluate<Fields extends QueryFields>(
	definition: SelectionSource,
	value: SelectionValue<Fields>,
	record: unknown,
): Promise<QueryTruth> {
	assertOwned(definition, value);
	if (value.filter === undefined) return true;
	const cache = new WeakMap<object, Map<SelectionSource, Map<string, Cell>>>();
	const prepared = prepare(value.filter, definition, record, [{ remaining: definition.maximumCollectionItems }]);
	return compare(prepared);

	/** Own every referenced field before the first asynchronous validator runs. */
	function cell(scope: SelectionSource, input: unknown, field: string): Cell {
		let fields: Map<string, Cell> | undefined;
		if (typeof input === 'object' && input !== null) {
			let scopes = cache.get(input);
			if (scopes === undefined) cache.set(input, scopes = new Map());
			fields = scopes.get(scope);
			if (fields === undefined) scopes.set(scope, fields = new Map());
			const existing = fields.get(field);
			if (existing !== undefined) return existing;
		}
		let found = get(scope, input, field);
		if (found.status === 'present' && found.value !== undefined) {
			try {
				found = { status: 'present', value: copyValue(found.value, scope) };
			} catch {
				found = { status: 'present', value: undefined };
			}
		}
		const result: Cell = { input: found };
		fields?.set(field, result);
		return result;
	}

	/** Expand a bounded collection without flattening the meaning of its child rule. */
	function prepare(
		node: SelectionExpression,
		scope: SelectionSource,
		input: unknown,
		budgets: readonly VisitBudget[],
	): Prepared {
		if ('field' in node) return { kind: 'field', scope, condition: node, cell: cell(scope, input, node.field) };
		if (node.kind === 'not') return { kind: 'not', child: prepare(node.filter, scope, input, budgets) };
		if (node.kind === 'all' || node.kind === 'any') {
			return { kind: node.kind, children: node.filters.map((child) => prepare(child, scope, input, budgets)) };
		}
		const collection = state(scope).collections[node.collection]!;
		const found = read(input, collection.path);
		if (
			found.status !== 'present' || !Array.isArray(found.value) ||
			Object.getPrototypeOf(found.value) !== Array.prototype
		) return { kind: 'unknown' };
		const items = found.value;
		if (budgets.some((budget) => items.length > budget.remaining)) {
			throw new RangeError('Selection evaluation exceeds maximumCollectionItems.');
		}
		for (const budget of budgets) budget.remaining -= items.length;
		const children: Prepared[] = [];
		for (let index = 0; index < items.length; index++) {
			const descriptor = Object.getOwnPropertyDescriptor(items, String(index));
			if (descriptor === undefined || !('value' in descriptor)) {
				children.push({ kind: 'unknown' });
				continue;
			}
			children.push(prepare(node.filter, collection.selection, descriptor.value, [...budgets, {
				remaining: collection.selection.maximumCollectionItems,
			}]));
		}
		return { kind: 'collection', operator: node.operator, children };
	}

	/** Short circuit comparisons after full data preflight, retaining unknown. */
	async function compare(node: Prepared): Promise<QueryTruth> {
		if (node.kind === 'unknown') return 'unknown';
		if (node.kind === 'field') {
			const present = node.cell.input;
			const operator = node.condition.operator;
			if (present.status === 'invalid') return 'unknown';
			if (operator === 'exists') return present.status === 'present';
			if (operator === 'isMissing') return present.status === 'missing';
			if (present.status !== 'present' || present.value === undefined) return 'unknown';
			if (present.value === null) return scalar(operator, null, node.condition.value, node.scope);
			const checked = await (node.cell.checked ??= validate(node.scope, node.condition.field, present.value));
			return checked.status === 'present'
				? scalar(operator, checked.value, node.condition.value, node.scope)
				: 'unknown';
		}
		if (node.kind === 'not') return negate(await compare(node.child));
		const none = node.kind === 'collection' && node.operator === 'none';
		const every = node.kind === 'all' || (node.kind === 'collection' && node.operator === 'every');
		let unknown = false;
		for (const child of node.children) {
			const result = await compare(child);
			if (result === 'unknown') unknown = true;
			else if (result !== every) {
				const answer = !every;
				return none ? negate(answer) : answer;
			}
		}
		const result = unknown ? 'unknown' : every;
		return none ? negate(result) : result;
	}
}

/** Validate copied input once; schema failures are unknown while thrown defects propagate. */
async function validate(scope: SelectionSource, field: string, input: unknown): Promise<QueryFieldResult> {
	const result = await scope.fields[field]!.schema['~standard'].validate(input);
	if (result.issues) return { status: 'invalid' };
	try {
		return { status: 'present', value: copyValue(result.value, scope) };
	} catch {
		return { status: 'invalid' };
	}
}

/** Negation never turns absent evidence into a successful match. */
function negate(value: QueryTruth): QueryTruth {
	return value === 'unknown' ? value : !value;
}

/** Compare already bounded schema output without JavaScript coercion between value kinds. */
function scalar(operator: QueryOperatorName, actual: unknown, expected: unknown, limits: SelectionSource): QueryTruth {
	if (operator === 'isNull') return actual === null;
	if (operator === 'isNotNull') return actual !== null && actual !== undefined;
	if (operator === 'eq' || operator === 'ne') {
		const equal = encodeValue(actual, limits) === encodeValue(expected, limits);
		return operator === 'eq' ? equal : !equal;
	}
	if (operator === 'in' || operator === 'nin') {
		const key = encodeValue(actual, limits);
		const included = (expected as readonly unknown[]).some((value) => key === encodeValue(value, limits));
		return operator === 'in' ? included : !included;
	}
	if (actual === null || expected === null) return 'unknown';
	if (operator === 'between') {
		const [low, high] = expected as readonly [unknown, unknown];
		const lower = ordered(actual, low);
		const upper = ordered(actual, high);
		if (lower === undefined || upper === undefined) return 'unknown';
		return lower >= 0 && upper <= 0;
	}
	if (operator === 'gt' || operator === 'gte' || operator === 'lt' || operator === 'lte') {
		const order = ordered(actual, expected);
		if (order === undefined) return 'unknown';
		if (operator === 'gt') return order > 0;
		if (operator === 'gte') return order >= 0;
		if (operator === 'lt') return order < 0;
		return order <= 0;
	}
	if (typeof actual !== 'string' || typeof expected !== 'string') return 'unknown';
	switch (operator) {
		case 'contains':
			return actual.includes(expected);
		case 'icontains':
			return actual.toLowerCase().includes(expected.toLowerCase());
		case 'startsWith':
			return actual.startsWith(expected);
		case 'endsWith':
			return actual.endsWith(expected);
		default:
			throw new TypeError('Unsupported portable selection operator.');
	}
}

/** Dates compare by epoch time; other ordered values require the same scalar type. */
function ordered(left: unknown, right: unknown): number | undefined {
	if (left instanceof Date && right instanceof Date) return Math.sign(left.getTime() - right.getTime());
	if (typeof left !== typeof right) return undefined;
	if (
		typeof left === 'number' && typeof right === 'number' ||
		typeof left === 'bigint' && typeof right === 'bigint' ||
		typeof left === 'string' && typeof right === 'string'
	) {
		if (left < right) return -1;
		return left > right ? 1 : 0;
	}
	return undefined;
}
