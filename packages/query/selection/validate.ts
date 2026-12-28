/** Admit semantic selection data before asynchronous schema validation begins. @module */
import * as record from '@okikio/collection/record';
import type { QueryIssue, QueryParseResult } from '../validation.ts';
import { failure, issue } from '../validation.ts';
import { parseOperatorValue } from '../filters.ts';
import { copyValue, ownedOperand } from '../url/value.ts';
import { isOwned, own, state } from './state.ts';
import type { SelectionExpression, SelectionSource, SelectionValue } from './types.ts';

/** Own field operands before yielding; callbacks cannot alter a later branch's input. */
interface PendingCondition {
	/** Scope owns the field's validator and limits. */
	readonly scope: SelectionSource;
	/** Public condition identity. */
	readonly field: string;
	/** Enabled operator, established during structural preflight. */
	readonly operator: string;
	/** Already copied raw operand; absent for nullary operations. */
	readonly value?: unknown;
	/** Source location retained for validator issues. */
	readonly path: readonly PropertyKey[];
}

/** Read dense own data slots before walking a Boolean group's children. */
function children(value: unknown, maximum: number): readonly unknown[] | undefined {
	if (
		!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
		value.length === 0 || value.length > maximum
	) return undefined;
	const output: unknown[] = [];
	for (let index = 0; index < value.length; index++) {
		const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
		if (descriptor === undefined || !('value' in descriptor)) return undefined;
		output.push(descriptor.value);
	}
	return output;
}

/** Validate complete scope, shape and work budgets before any schema callback runs. @internal */
export async function safeCreate(
	definition: SelectionSource,
	input: unknown = {},
): Promise<QueryParseResult<SelectionValue>> {
	state(definition);
	if (isOwned(definition, input)) return { success: true, value: input };
	const issues: QueryIssue[] = [];
	if (!record.is(input) || Object.keys(input).some((key) => key !== 'filter')) {
		return failure([issue('invalid-input', 'A selection input accepts only an optional filter.', [])]);
	}
	if (input.filter === undefined) return { success: true, value: own(definition, Object.freeze({})) };
	const pending: PendingCondition[] = [];
	const active = new Set<object>();
	let nodes = 0;
	let leaves = 0;
	/** Pending AST leaves refer to bounded slots until schema validation completes. */
	type Pending =
		| number
		| Readonly<{ kind: 'all' | 'any'; filters: readonly Pending[] }>
		| Readonly<{ kind: 'not'; filter: Pending }>
		| Readonly<{ kind: 'collection'; collection: string; operator: 'some' | 'every' | 'none'; filter: Pending }>;
	const tree = visit(input.filter, definition, ['filter'], 1, 1, { leaves: 0 });
	if (issues.length > 0 || tree === undefined) return failure(issues);
	const checked: SelectionExpression[] = [];
	for (const condition of pending) {
		const core = state(condition.scope).core;
		const operator = core.filters[condition.field]!.find((entry) => entry.name === condition.operator)!;
		const result = await parseOperatorValue(
			core.fields[condition.field]!.schema,
			operator,
			condition.value,
			condition.path,
			core,
			issues,
			true,
		);
		if (result.accepted) {
			checked.push(
				Object.freeze(
					Object.defineProperties(
						{ field: condition.field, operator: operator.name },
						result.hasValue ? { value: ownedOperand(result.value, condition.scope) } : {},
					),
				) as SelectionExpression,
			);
		}
	}
	if (issues.length > 0) return failure(issues);
	return { success: true, value: own(definition, Object.freeze({ filter: resolve(tree) })) };

	/** Copy a permitted authored node, including operands, before yielding to external validators. */
	function visit(
		value: unknown,
		scope: SelectionSource,
		location: readonly PropertyKey[],
		depth: number,
		localDepth: number,
		local: { leaves: number },
	): Pending | undefined {
		if (++nodes > definition.maximumFilters * definition.maximumDepth) {
			issues.push(issue('too-many-filters', 'The selection exceeds its expression work budget.', location));
			return undefined;
		}
		if (depth > definition.maximumDepth || localDepth > scope.maximumDepth) {
			issues.push(issue('expression-too-deep', 'The selection exceeds its expression depth.', location));
			return undefined;
		}
		if (!record.is(value) || active.has(value)) {
			issues.push(issue('invalid-expression', 'Selection nodes must be acyclic plain data records.', location));
			return undefined;
		}
		active.add(value);
		try {
			if (Object.hasOwn(value, 'field')) {
				if (++leaves > definition.maximumFilters || ++local.leaves > scope.maximumFilters) {
					issues.push(issue('too-many-filters', 'The selection has too many field conditions.', location));
					return undefined;
				}
				if (Object.keys(value).some((key) => key !== 'field' && key !== 'operator' && key !== 'value')) {
					issues.push(
						issue('invalid-expression', 'A field condition accepts field, operator and value only.', location),
					);
					return undefined;
				}
				if (typeof value.field !== 'string' || !Object.hasOwn(scope.fields, value.field)) {
					issues.push(
						issue('unknown-field', 'The field is not declared in this selection scope.', [...location, 'field']),
					);
					return undefined;
				}
				const operator = (scope.filters[value.field] ?? []).find((entry) => entry.name === value.operator);
				if (operator === undefined) {
					issues.push(
						issue('unknown-operator', 'The operator is not enabled for this field.', [...location, 'operator']),
					);
					return undefined;
				}
				if (Object.hasOwn(value, 'value') === (operator.value === 'none')) {
					issues.push(issue('invalid-value', 'This operator has an incorrect operand count.', [...location, 'value']));
					return undefined;
				}
				let operand: unknown;
				try {
					if (operator.value !== 'none') operand = copyValue(value.value, scope);
				} catch {
					issues.push(
						issue('invalid-value', 'The operand must be bounded portable query data.', [...location, 'value']),
					);
					return undefined;
				}
				const index = pending.length;
				pending.push({
					scope,
					field: value.field,
					operator: operator.name,
					...(operator.value === 'none' ? {} : { value: operand }),
					path: [...location, 'value'],
				});
				return index;
			}
			if (value.kind === 'collection') {
				let collection;
				if (typeof value.collection === 'string' && Object.hasOwn(state(scope).collections, value.collection)) {
					collection = state(scope).collections[value.collection];
				}
				if (
					collection === undefined ||
					(value.operator !== 'some' && value.operator !== 'every' && value.operator !== 'none') ||
					Object.keys(value).some((key) => !['kind', 'collection', 'operator', 'filter'].includes(key))
				) {
					issues.push(
						issue(
							'invalid-expression',
							'A collection condition requires a declared collection and some, every or none.',
							location,
						),
					);
					return undefined;
				}
				const filter = visit(value.filter, collection.selection, [...location, 'filter'], depth + 1, 1, { leaves: 0 });
				return filter === undefined
					? undefined
					: { kind: 'collection', collection: value.collection as string, operator: value.operator, filter };
			}
			if (
				(value.kind !== 'all' && value.kind !== 'any' && value.kind !== 'not') ||
				!scope.expressions.includes(value.kind)
			) {
				issues.push(issue('unsupported-expression', 'The Boolean operation is not enabled in this scope.', location));
				return undefined;
			}
			if (Object.keys(value).some((key) => key !== 'kind' && key !== (value.kind === 'not' ? 'filter' : 'filters'))) {
				issues.push(issue('invalid-expression', 'The Boolean node has unexpected properties.', location));
				return undefined;
			}
			if (value.kind === 'not') {
				const filter = visit(value.filter, scope, [...location, 'filter'], depth + 1, localDepth + 1, local);
				return filter === undefined ? undefined : { kind: 'not', filter };
			}
			const list = children(value.filters, Math.min(scope.maximumSiblings, definition.maximumSiblings));
			if (list === undefined) {
				issues.push(
					issue('too-many-siblings', 'A Boolean group requires a bounded nonempty own-data array.', location),
				);
				return undefined;
			}
			const filters: Pending[] = [];
			for (let index = 0; index < list.length; index++) {
				const child = visit(list[index], scope, [...location, 'filters', index], depth + 1, localDepth + 1, local);
				if (child !== undefined) filters.push(child);
				if (nodes > definition.maximumFilters * definition.maximumDepth) break;
			}
			return { kind: value.kind, filters };
		} finally {
			active.delete(value);
		}
	}

	/** Replace pending leaf slots with their owned validated conditions. */
	function resolve(node: Pending): SelectionExpression {
		if (typeof node === 'number') return checked[node]!;
		if ('filters' in node) return Object.freeze({ kind: node.kind, filters: Object.freeze(node.filters.map(resolve)) });
		return Object.freeze({ ...node, filter: resolve(node.filter) });
	}
}
