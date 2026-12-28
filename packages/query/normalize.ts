import * as expression from './expression.ts';
import type { QueryBooleanExpression, QueryExpression } from './expression.ts';
import type { QueryFields, QueryFilter, QueryValue } from './types.ts';
import type { QueryValueLimits } from './url/value.ts';
import { encodeValue, ownedOperand } from './url/value.ts';

import type { QueryExpressionInspection } from './expression.ts';

/** Authored tree plus a separate canonical projection for editors and identity. */
export interface QueryInspection<Fields extends QueryFields = QueryFields> {
	/** Authored Boolean tree; leaf conditions carry field-schema-validated operands. */
	readonly filter?: QueryExpression<QueryFilter<Fields>>;
	/** Separate canonical value used for identity while leaving the authored tree intact. */
	readonly normalized: QueryValue<Fields>;
	/** Tree grammar or measured structural information for the authored expression. */
	readonly expression: QueryExpressionInspection;
}

/** Distinguish a validated field condition from a Boolean node by its field discriminant. */
export function isFilter<Fields extends QueryFields>(
	value: QueryExpression<QueryFilter<Fields>>,
): value is QueryFilter<Fields> {
	return 'field' in value;
}

/**
 * Read the conditions of an already checked AND-only filter as one frozen list.
 *
 * A conjunction means conditions joined by AND: each must match. Simple array or
 * storage providers can apply every returned condition without walking a tree.
 * An absent filter produces an empty list. One leaf produces a one-condition
 * list. If any OR or NOT group is present, the result is undefined because
 * flattening it into AND would change its meaning.
 * This reads a filter; it neither builds an expression nor compares records. Call the
 * definition's create() or parse() first: this reader does not validate untrusted trees.
 */
export function conjunction<Fields extends QueryFields>(
	value: QueryExpression<QueryFilter<Fields>> | undefined,
): readonly QueryFilter<Fields>[] | undefined {
	if (value === undefined) return Object.freeze([]);
	if (isFilter(value)) return Object.freeze([value]);
	if (value.kind !== 'all') return undefined;
	const result: QueryFilter<Fields>[] = [];
	for (const child of value.filters) {
		const leaves = conjunction(child);
		if (leaves === undefined) return undefined;
		result.push(...leaves);
	}
	return Object.freeze(result);
}

/** Read the original expression without canonicalizing or flattening its groups. */
export function authoredFilter<Fields extends QueryFields>(
	value: QueryValue<Fields>,
): QueryExpression<QueryFilter<Fields>> | undefined {
	return value.filter;
}

/** Create one immutable query value with one explicit expression representation. */
export function withFilter<Fields extends QueryFields>(
	filter: QueryExpression<QueryFilter<Fields>> | undefined,
	rest: Omit<QueryValue<Fields>, 'filter'>,
): QueryValue<Fields> {
	return Object.freeze({ ...(filter === undefined ? {} : { filter }), ...rest });
}

/** Canonical semantics; the input's authored expression and field order stay intact. */
export function normalize<Fields extends QueryFields>(
	value: QueryValue<Fields>,
	limits: QueryValueLimits = {},
): QueryValue<Fields> {
	const authored = authoredFilter(value);
	const filter = authored === undefined ? undefined : normalizeFilter(authored, limits);
	const fields = value.fields.kind === 'simple'
		? Object.freeze({ kind: 'simple' as const, fields: Object.freeze([...new Set(value.fields.fields)].sort(compare)) })
		: Object.freeze({
			kind: 'resource' as const,
			resources: Object.freeze(
				Object.fromEntries(
					Object.entries(value.fields.resources).sort(([a], [b]) => compare(a, b)).map(
						([name, fields]) => [name, Object.freeze([...new Set(fields)].sort(compare))],
					),
				),
			),
		});
	return withFilter(filter, {
		order: Object.freeze(value.order.map((entry) => Object.freeze({ ...entry }))),
		fields,
		pagination: Object.freeze(
			value.pagination.kind === 'offset'
				? {
					kind: 'offset' as const,
					limit: value.pagination.limit,
					offset: value.pagination.offset,
					source: 'offset' as const,
				}
				: { ...value.pagination },
		),
	});
}

/** Inspect authored order and a separate normalized projection. */
export function inspect<Fields extends QueryFields>(
	value: QueryValue<Fields>,
	limits: QueryValueLimits = {},
): QueryInspection<Fields> {
	const filter = authoredFilter(value);
	return Object.freeze({
		...(filter === undefined ? {} : { filter }),
		normalized: normalize(value, limits),
		expression: filter === undefined
			? Object.freeze({ maximumDepth: 0, leafCount: 0, maximumSiblings: 0 })
			: expression.inspect(filter, isFilter<Fields>),
	});
}

/** Canonicalize commutative groups and membership values while retaining NOT and typed scalar identity. */
function normalizeFilter<Fields extends QueryFields>(
	value: QueryExpression<QueryFilter<Fields>>,
	limits: QueryValueLimits,
): QueryExpression<QueryFilter<Fields>> {
	if (isFilter(value)) {
		if (value.operator !== 'in' && value.operator !== 'nin') {
			return Object.freeze(
				Object.defineProperties(
					{ field: value.field, operator: value.operator },
					Object.hasOwn(value, 'value') ? { value: ownedOperand(value.value, limits) } : {},
				),
			) as QueryFilter<Fields>;
		}
		const values = value.value as readonly unknown[];
		const unique = new Map(values.map((entry) => [encodeValue(entry, limits), entry]));
		return Object.freeze(Object.defineProperties({ field: value.field, operator: value.operator }, {
			value: ownedOperand([...unique].sort(([a], [b]) => compare(a, b)).map(([, entry]) => entry), limits),
		})) as QueryFilter<Fields>;
	}
	if (value.kind === 'not') {
		const child = normalizeFilter(value.filter, limits);
		if (!isFilter(child) && child.kind === 'not') return child.filter;
		return Object.freeze({ kind: 'not', filter: child });
	}
	const children = value.filters.flatMap((child) => {
		const result = normalizeFilter(child, limits);
		if (!isFilter(result) && result.kind === value.kind) return result.filters;
		return [result];
	});
	const unique = new Map(children.map((child) => [expressionKey(child, limits), child]));
	const filters = Object.freeze([...unique].sort(([a], [b]) => compare(a, b)).map(([, child]) => child));
	return filters.length === 1 ? filters[0]! : Object.freeze({ kind: value.kind, filters });
}

/** Encode unambiguous typed identity for deduplication; author order remains in the original tree. */
function expressionKey<Fields extends QueryFields>(
	value: QueryExpression<QueryFilter<Fields>>,
	limits: QueryValueLimits,
): string {
	if (isFilter(value)) {
		return JSON.stringify([
			value.field,
			value.operator,
			value.value === undefined ? '' : encodeValue(value.value, limits),
		]);
	}
	const node: QueryBooleanExpression<QueryFilter<Fields>> = value;
	return node.kind === 'not'
		? JSON.stringify(['not', expressionKey(node.filter, limits)])
		: JSON.stringify([node.kind, node.filters.map((child) => expressionKey(child, limits))]);
}

/** Compare canonical text by code units, independent of machine locale. */
function compare(a: string, b: string): number {
	if (a < b) return -1;
	return a > b ? 1 : 0;
}
