import { withFilter } from './normalize.ts';
import type { QueryFields, QueryIssue, QueryParseResult, QueryPolicy } from './types.ts';
import { parseFields } from './fields.ts';
import { parseSorts } from './sort.ts';
import { parsePagination } from './pagination/definition.ts';
import { failure, issue } from './validation.ts';
import { parseFilters } from './filters.ts';
import { normalizeInput } from './url/wire.ts';

import type { QueryExpression } from './expression.ts';
import type { QueryFilter } from './filters.ts';
import type { QuerySort } from './sort.ts';
import type { QueryFieldSelection } from './fields.ts';
import type { CursorPagination, OffsetPagination } from './pagination/types.ts';

/** Complete normalized collection query. */
export interface QueryValue<Fields extends QueryFields = QueryFields> {
	/** Authored Boolean tree. Omission means that no filter conditions were supplied. */
	readonly filter?: QueryExpression<QueryFilter<Fields>>;
	/** Sort entries in priority order; canonical normalization does not reorder their priority. */
	readonly order: readonly QuerySort<keyof Fields & string>[];
	/** Public field declarations or sparse projection; hidden fields remain unavailable to clients. */
	readonly fields: QueryFieldSelection<keyof Fields & string>;
	/** Enabled static modes or one validated request window; mixed client modes are rejected. */
	readonly pagination: CursorPagination | OffsetPagination;
}

/**
 * Validate one wire request, applying the definition's field schemas and budgets.
 * Parameter bounds are checked before asynchronous field validation. The result
 * combines checked filters, ordered sorts, selected fields, and one page. Schema
 * issues become query issues; exceptions thrown by a validator remain exceptions.
 *
 * @internal
 */
export async function safeParse<Fields extends QueryFields>(
	definition: QueryPolicy<Fields>,
	input: unknown,
): Promise<QueryParseResult<QueryValue<Fields>>> {
	const issues: QueryIssue[] = [];
	const entries = normalizeInput(input, issues, definition.maximumParameters, definition.maximumDepth, definition);
	if ([...entries.values()].reduce((count, values) => count + values.length, 0) > definition.maximumParameters) {
		issues.push(issue(
			'too-many-parameters',
			`At most ${definition.maximumParameters} query parameters are allowed.`,
			[],
		));
	}
	if (issues.length > 0) return failure(issues);

	const filters = await parseFilters(definition, entries, issues);
	const order = parseSorts(definition, entries, issues);
	const fields = parseFields(definition, entries, issues);
	const parsedPagination = parsePagination(definition.pagination, entries, issues);
	if (issues.length > 0) return failure(issues);

	return Object.freeze({
		success: true,
		value: withFilter(filters, {
			order: Object.freeze(order),
			fields,
			pagination: parsedPagination,
		}),
	});
}
