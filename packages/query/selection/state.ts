/** Definition-owned policies and checked requests; no global mutable registry. @module */
import type { QueryDefinition, QueryPolicy } from '../definition.ts';
import type { CollectionPath, SelectionSource, SelectionValue } from './types.ts';

/** Core query policy and normalized collection paths owned by one definition. */
export interface SelectionState {
	/** Existing parser/codec contract used without exposing page defaults. */
	readonly core: QueryPolicy & Pick<QueryDefinition, 'safeParse'>;
	/** Explicit paths, resolved once during declaration. */
	readonly collections: Readonly<Record<string, Required<CollectionPath>>>;
}

/** A module-private identity key carries state on its actual owner. */
const ownership = Symbol('query selection ownership');

/** The definition owns admitted requests without keeping them alive. */
interface OwnedState extends SelectionState {
	/** Identity check rejects a copied private property on another object. */
	readonly owner: SelectionSource;
	/** Exact checked request objects, scoped to this definition's lifetime. */
	readonly requests: WeakSet<object>;
}

/** Attach private state before the definition is frozen. @internal */
export function register(definition: SelectionSource, value: SelectionState): void {
	Object.defineProperty(definition, ownership, {
		value: Object.freeze({ ...value, owner: definition, requests: new WeakSet<object>() }),
		enumerable: false,
	});
}

/** Read only an own data property, then require its original definition identity. @internal */
function owned(definition: SelectionSource): OwnedState {
	const descriptor = Object.getOwnPropertyDescriptor(definition, ownership);
	const hasValue = descriptor !== undefined && 'value' in descriptor;
	const value = hasValue ? descriptor.value as OwnedState : undefined;
	if (value?.owner !== definition) throw new TypeError('Use a selection produced by query.selection().');
	return value;
}

/** Resolve private policy without a process-global catalog. @internal */
export function state(definition: SelectionSource): SelectionState {
	return owned(definition);
}

/** Register an admitted value on its definition while retaining plain serialization. @internal */
export function own<Value extends SelectionValue>(definition: SelectionSource, value: Value): Value {
	owned(definition).requests.add(value);
	return value;
}

/** Reuse an admitted request without applying its input schema to checked outputs. @internal */
export function isOwned(definition: SelectionSource, value: unknown): value is SelectionValue {
	return typeof value === 'object' && value !== null && owned(definition).requests.has(value);
}

/** Checked selections cannot be reused with a different field or collection policy. @internal */
export function assertOwned(definition: SelectionSource, value: SelectionValue): void {
	if (!isOwned(definition, value)) throw new TypeError('Create or parse this value with the selected definition.');
}
