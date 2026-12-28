import type { QueryFields, QueryOrder, QueryPolicy, QuerySort, QueryValue } from '../types.ts';

import { encode as encodePage } from '../pagination/mod.ts';
import { wireOperator } from './operators.ts';
import type { QueryExpression } from '../expression.ts';
import type { QueryFilter } from '../types.ts';
import { authoredFilter, isFilter, normalize } from '../normalize.ts';
import { encodeLegacyValue, encodeValue, isTagged } from './value.ts';

/**
 * Encode a checked query as URL parameters while preserving authored filter order,
 * literal values, sort priority, field selection, and page style. Pass only values
 * produced by parse() or create(); encoding does not rerun field schemas.
 * Pagination is checked against the policy before a link is returned.
 */
export function encode<Fields extends QueryFields>(
	definition: QueryPolicy<Fields>,
	value: QueryValue<Fields>,
	canonical = false,
): URLSearchParams {
	const parameters = new URLSearchParams();
	const filter = authoredFilter(value);
	if (filter !== undefined) {
		let flat: readonly QueryFilter<Fields>[] | undefined;
		if (!canonical) {
			if (isFilter(filter)) flat = [filter];
			else if (filter.kind === 'all' && filter.filters.length > 1 && filter.filters.every(isFilter)) {
				flat = filter.filters;
			}
		}
		const encoded = flat?.map((leaf) => {
			const nullary = definition.filters[leaf.field]?.find((operator) =>
				operator.name === leaf.operator
			)?.value === 'none';
			const implicit = leaf.operator === 'eq' || leaf.operator === 'isNull' || leaf.operator === 'isNotNull';
			const name = `filter[${leaf.field}]${implicit ? '' : `[${wireOperator(leaf.operator)}]`}`;
			let raw: string;
			if (leaf.operator === 'isNull') raw = 'null';
			else if (leaf.operator === 'isNotNull') raw = 'not_null';
			else if (nullary) raw = '';
			else {
				raw = encodeLegacyValue(
					operand(leaf),
					definition,
					leaf.operator === 'in' || leaf.operator === 'nin' || leaf.operator === 'between',
				);
			}
			return [name, raw] as const;
		});
		if (flat !== undefined && encoded !== undefined && preservesOrder(flat, encoded)) {
			for (const [name, raw] of encoded) parameters.append(name, raw);
		} else appendExpression(filter, 'filter');
	}
	/** Explicit indices retain authored sibling order and typed payloads avoid implicit null/list interpretation. */
	function appendExpression(node: QueryExpression<QueryFilter<Fields>>, name: string): void {
		if (isFilter(node)) {
			const nameWithOperator = `${name}[${node.field}][${wireOperator(node.operator)}]`;
			const nullary = definition.filters[node.field]?.find((operator) =>
				operator.name === node.operator
			)?.value === 'none';
			parameters.append(nameWithOperator, nullary ? '' : encodeValue(operand(node), definition));
		} else if (node.kind === 'not') appendExpression(node.filter, `${name}[$not]`);
		else node.filters.forEach((child, index) => appendExpression(child, `${name}[$${node.kind}][${index}]`));
	}
	/** A field owns the inverse of its transformation; the URL codec owns scalar escaping. */
	function operand(leaf: QueryFilter<Fields>): unknown {
		const encoder = definition.fields[leaf.field]?.encode;
		if (encoder === undefined) return leaf.value;
		/** URL encoding is synchronous; observe a rejected async inverse before refusing its result. */
		const write = (value: unknown): unknown => {
			const result = encoder(value);
			if (
				result !== null && (typeof result === 'object' || typeof result === 'function') &&
				typeof (result as { then?: unknown }).then === 'function'
			) {
				void Promise.resolve(result).catch(() => undefined);
				throw new TypeError('Query field encoders must return synchronously.');
			}
			return result;
		};
		if (leaf.operator === 'in' || leaf.operator === 'nin' || leaf.operator === 'between') return leaf.value.map(write);
		return write(leaf.value);
	}
	if (!sameOrder(value.order, definition.order)) {
		parameters.set('sort', value.order.map((entry) => `${entry.field}:${entry.direction}`).join(','));
	}
	if (value.fields.kind === 'simple') {
		if (!sameStrings(value.fields.fields, definition.defaultFields)) {
			parameters.set('fields', value.fields.fields.join(','));
		}
	} else {
		for (const [resource, fields] of Object.entries(value.fields.resources)) {
			parameters.set(`fields[${resource}]`, fields.join(','));
		}
	}
	for (const [name, entry] of encodePage(definition.pagination, value.pagination)) parameters.set(name, entry);
	return parameters;
}

/**
 * Compact parameters are collected by field and operator before parsing.
 * Use indexed groups if that collection would reorder children or mix raw and
 * tagged operands at one path. An explicit one-child AND also needs an index.
 */
function preservesOrder(
	leaves: readonly { readonly field: string }[],
	entries: readonly (readonly [string, string])[],
): boolean {
	const fields = new Map<string, { name: string; tagged: boolean }>();
	let previous: string | undefined;
	for (const [index, [name, raw]] of entries.entries()) {
		const field = leaves[index]!.field;
		const tagged = isTagged(raw);
		const seen = fields.get(field);
		if (seen === undefined) fields.set(field, { name, tagged });
		else if (previous !== field || seen.name !== name || seen.tagged !== tagged) return false;
		previous = field;
	}
	return true;
}

/**
 * Compare complete sort priority and tiebreaker flags before omitting a default order from a URL.
 *
 * @internal
 */
export function sameOrder(left: readonly QuerySort[], right: readonly QueryOrder[]): boolean {
	return left.length === right.length && left.every((entry, index) => {
		const candidate = right[index];
		return candidate !== undefined && entry.field === candidate.field && entry.direction === candidate.direction &&
			entry.tiebreaker === candidate.tiebreaker;
	});
}

/**
 * Compare selection order exactly before omitting default fields from an authored URL.
 *
 * @internal
 */
export function sameStrings(left: readonly string[], right: readonly string[]): boolean {
	return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

/** Canonical collection URL identity, independent of authored conjunction order. */
export function stringify<Fields extends QueryFields>(
	definition: QueryPolicy<Fields>,
	value: QueryValue<Fields>,
): string {
	return encode(definition, normalize(value, definition), true).toString();
}
