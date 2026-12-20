/** Filter-only URL transport, reusing the existing typed values and field inverses. @module */
import * as record from '@okikio/collection/record';
import type { QueryIssue, QueryParseResult } from '../validation.ts';
import { failure, issue } from '../validation.ts';
import { decodeValue, encodeValue, isTagged } from '../url/value.ts';
import { normalizeInput } from '../url/wire.ts';
import { assertOwned, own, state } from './state.ts';
import { safeCreate } from './validate.ts';
import { limits as expressionLimits } from './snapshot.ts';
import type { SelectionExpression, SelectionSource, SelectionValue } from './types.ts';

/**
 * Filter-only input accepts existing bracket parameters. A correlated expression
 * uses one filter=~json: value containing the same typed Boolean/collection tree.
 * The complete expression has a derived finite byte budget; each operand still
 * obeys the definition's own limits during semantic validation.
 * @internal
 */
export async function safeParse(
	definition: SelectionSource,
	input: unknown,
): Promise<QueryParseResult<SelectionValue>> {
	const issues: QueryIssue[] = [];
	// A flat parameter record must preserve the whole-expression spelling used by encode().
	if (record.is(input) && isTagged(input.filter)) {
		if (Object.keys(input).length !== 1) {
			return failure([
				issue('invalid-expression', 'A whole selection requires one tagged filter with no other parameters.', [
					'filter',
				]),
			]);
		}
		input = new URLSearchParams([['filter', input.filter]]);
	}
	const entries = normalizeInput(input, issues, definition.maximumParameters, definition.maximumDepth, definition);
	if ([...entries.values()].reduce((count, values) => count + values.length, 0) > definition.maximumParameters) {
		issues.push(issue('too-many-parameters', 'The selection has too many URL parameters.', []));
	}
	if ([...entries.keys()].some((key) => key !== 'filter' && !key.startsWith('filter['))) {
		issues.push(
			issue('invalid-input', 'Selection URLs accept filters only; paging, sorting and projections are separate.', []),
		);
	}
	if (issues.length > 0) return failure(issues);
	const whole = entries.get('filter');
	if (whole !== undefined) {
		if (entries.size !== 1 || whole.length !== 1 || !isTagged(whole[0])) {
			return failure([
				issue('invalid-expression', 'A whole selection requires one tagged filter with no bracket filters.', [
					'filter',
				]),
			]);
		}
		let filter: unknown;
		try {
			const limits = expressionLimits(definition);
			filter = decodeValue(whole[0], limits.maximumValueLength!, limits.maximumValueNodes!, limits);
		} catch {
			return failure([issue('invalid-value', 'The encoded selection is malformed or exceeds its limits.', ['filter'])]);
		}
		return safeCreate(definition, { filter });
	}
	const result = await state(definition).core.safeParse(input);
	if (!result.success) return result;
	return {
		success: true,
		value: own(
			definition,
			Object.freeze(
				result.value.filter === undefined ? {} : { filter: result.value.filter },
			),
		),
	};
}

/** Encode an owned selection; schema inverses run once for each operand. @internal */
export function encode(definition: SelectionSource, value: SelectionValue): URLSearchParams {
	assertOwned(definition, value);
	const parameters = new URLSearchParams();
	if (value.filter !== undefined) {
		parameters.set('filter', encodeValue(input(value.filter, definition), expressionLimits(definition)));
	}
	return parameters;
}

/** Project checked schema outputs back to their input contracts without changing scopes. */
function input(node: SelectionExpression, scope: SelectionSource): unknown {
	if ('field' in node) {
		const field = scope.fields[node.field]!;
		if (
			node.operator === 'isNull' || node.operator === 'isNotNull' || node.operator === 'exists' ||
			node.operator === 'isMissing'
		) {
			return { field: node.field, operator: node.operator };
		}
		const saved = node.value;
		/** Detect an async inverse before it can escape through JSON encoding. */
		const write = (value: unknown): unknown => {
			const result = field.encode === undefined ? value : field.encode(value);
			if (
				result !== null && (typeof result === 'object' || typeof result === 'function') &&
				typeof (result as { then?: unknown }).then === 'function'
			) {
				void Promise.resolve(result).catch(() => undefined);
				throw new TypeError('Selection field encoders must return synchronously.');
			}
			return result;
		};
		const list = node.operator === 'in' || node.operator === 'nin' || node.operator === 'between';
		return {
			field: node.field,
			operator: node.operator,
			value: list ? (saved as readonly unknown[]).map(write) : write(saved),
		};
	}
	if (node.kind === 'collection') {
		return { ...node, filter: input(node.filter, state(scope).collections[node.collection]!.selection) };
	}
	return node.kind === 'not'
		? { kind: 'not', filter: input(node.filter, scope) }
		: { kind: node.kind, filters: node.filters.map((child) => input(child, scope)) };
}
