/** Bounded ownership for archive data before hashing, parsing or asynchronous conversion. @module */
import * as json from '@okikio/collection/record/json';
import * as record from '@okikio/collection/record';

/** Archive budgets are separate from the allowance for each admitted reading. */
export interface LimitsType {
	/** Largest expanded or compact JSON representation in UTF-8 bytes. @default 16777216 */
	readonly maximumBytes?: number;
	/** Largest number of observations in one operation. @default 1000 */
	readonly maximumRecords?: number;
	/** Largest number of scanned definitions, including duplicates, or saved revisions. @default 256 */
	readonly maximumDefinitions?: number;
	/** Containers and primitive nodes in the expanded JSON tree. @default 500000 */
	readonly maximumNodes?: number;
}
/** Apply explicit finite budgets once per reader or writer. */
export function limits(input: LimitsType = {}): Required<LimitsType> {
	record.assert(input, 'meter archive limits');
	const output = {
		maximumBytes: input.maximumBytes ?? 16_777_216,
		maximumRecords: input.maximumRecords ?? 1_000,
		maximumDefinitions: input.maximumDefinitions ?? 256,
		maximumNodes: input.maximumNodes ?? 500_000,
	};
	for (const value of Object.values(output)) {
		if (!Number.isSafeInteger(value) || value < 1) {
			throw new RangeError('Meter archive limits must be positive safe integers.');
		}
	}
	return Object.freeze(output);
}
/** Freeze an owned JSON tree; no foreign objects, accessors or callbacks reach this walk. */
export function freeze<Value>(value: Value): Value {
	if (value !== null && typeof value === 'object') {
		for (const child of Object.values(value)) freeze(child);
		Object.freeze(value);
	}
	return value;
}
/** Copy with structural bounds and account escaped JSON bytes before returning an immutable snapshot. */
export function own<Value>(value: Value, policy: Required<LimitsType>): Value {
	const output = json.copy(value, {
		maximumDepth: 64,
		maximumNodes: policy.maximumNodes,
		maximumStringCodeUnits: policy.maximumBytes,
	});
	if (new TextEncoder().encode(JSON.stringify(output)).byteLength > policy.maximumBytes) {
		throw new RangeError('Meter archive exceeds maximumBytes.');
	}
	return freeze(output) as Value;
}

/** Running cost of a complete JSON unit, including its containers and separators. */
export interface Budget {
	bytes: number;
	nodes: number;
}
/** Count an already-owned JSON subtree before retaining it in a larger archive. */
export function charge(value: unknown, policy: Required<LimitsType>, budget: Budget, comma = false): void {
	const bytes = budget.bytes + new TextEncoder().encode(JSON.stringify(value)).byteLength + Number(comma);
	if (bytes > policy.maximumBytes) throw new RangeError('Meter archive exceeds maximumBytes.');
	let nodes = budget.nodes;
	/** Owned JSON is acyclic and already depth-bounded; each retained occurrence counts independently. */
	const visit = (item: unknown): void => {
		if (++nodes > policy.maximumNodes) throw new RangeError('Meter archive exceeds maximumNodes.');
		if (item !== null && typeof item === 'object') { for (const child of Object.values(item)) visit(child); }
	};
	visit(value);
	budget.bytes = bytes;
	budget.nodes = nodes;
}
