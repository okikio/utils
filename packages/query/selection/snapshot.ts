/** Own authored selection data before asynchronous schema admission. @module */
import { copyValue } from '../url/value.ts';
import type { QueryValueLimits } from '../url/value.ts';
import { state } from './state.ts';
import type { SelectionInput, SelectionSource } from './types.ts';

/**
 * Copy an authored expression using the selection's complete expression budget.
 * Each declared child contributes its operand limits. The copy retains field and
 * collection names, typed operands and Boolean structure without running schemas.
 *
 * This is preparation for later admission, such as retaining a report filter.
 * It does not validate the filter grammar or produce a checked request. Pass the
 * copied expression to create() or the selection's Standard Schema to admit it.
 * Dates are owned copies; mutating a returned Date does not change the input.
 */
export function snapshot<
	Source extends SelectionSource,
	const Filter extends NonNullable<
		SelectionInput<Source['fields'], Source['filters'], Source['collections']>['filter']
	>,
>(definition: Source, filter: Filter): Filter {
	return copyValue(filter, limits(definition));
}

/** Charge expression structure in addition to the existing per-operand budgets. */
export function limits(scope: SelectionSource): Required<QueryValueLimits> {
	const seen = new Set<SelectionSource>();
	let maximumValueLength = 32;
	let maximumValueDepth = 1;
	let maximumValueNodes = 1;
	let maximumValueBytes = 1;
	let maximumNameBytes = 0;
	/** A parent expression may use the operand policy of any declared child scope. */
	function visit(definition: SelectionSource): void {
		if (seen.has(definition)) return;
		seen.add(definition);
		maximumValueLength = Math.max(maximumValueLength, definition.maximumValueLength);
		maximumValueDepth = Math.max(maximumValueDepth, definition.maximumValueDepth);
		maximumValueNodes = Math.max(maximumValueNodes, definition.maximumValueNodes);
		maximumValueBytes = Math.max(maximumValueBytes, definition.maximumValueBytes);
		for (const name of [...Object.keys(definition.fields), ...Object.keys(definition.collections)]) {
			maximumValueLength = Math.max(maximumValueLength, name.length);
			maximumNameBytes = Math.max(maximumNameBytes, new TextEncoder().encode(name).byteLength);
		}
		for (const child of Object.values(state(definition).collections)) visit(child.selection);
	}
	visit(scope);
	/** Reject arithmetic overflow rather than turning a bound into Infinity. */
	const bounded = (value: number): number => {
		if (!Number.isSafeInteger(value)) throw new RangeError('Selection encoding limits exceed safe integer bounds.');
		return value;
	};
	return {
		maximumValueLength,
		maximumValueDepth: bounded(scope.maximumDepth * 3 + maximumValueDepth + 2),
		maximumValueNodes: bounded(scope.maximumFilters * (maximumValueNodes + scope.maximumDepth * 8 + 16)),
		maximumValueBytes: bounded(
			scope.maximumFilters * (maximumValueBytes + scope.maximumDepth * (maximumNameBytes * 6 + 256) + 1024),
		),
	};
}
