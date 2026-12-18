import type {
	Catalog,
	CatalogEntryIdentity,
	CatalogLike,
	CatalogMetadata,
	CatalogSelection,
	CatalogSelectionMetadata,
	DefinitionInput,
} from './types.ts';

/** Associate root catalogs with their construction metadata by identity. */
const catalogMetadata = new WeakMap<object, CatalogMetadata>();
/** Associate each selection with its owning catalog by identity. */
const selectionMetadata = new WeakMap<object, CatalogSelectionMetadata>();

/** Error raised when different definitions reuse one stable catalog identifier. */
export class CatalogConflictError extends Error {
	/** Stable identity used to correlate this contract or occurrence. */
	readonly id: string;
	/** First operand or observation retained in this ordered pair. */
	readonly first: CatalogEntryIdentity;
	/** Second operand or observation retained in this ordered pair. */
	readonly second: CatalogEntryIdentity;

	/** Retain both conflicting objects so a caller can identify the two sources of one reused ID. */
	constructor(id: string, first: CatalogEntryIdentity, second: CatalogEntryIdentity) {
		super(`Catalog identifier ${JSON.stringify(id)} is owned by different definition objects.`);
		this.name = 'CatalogConflictError';
		this.id = id;
		this.first = first;
		this.second = second;
	}
}

/** Error raised when a selection references a key that does not exist. */
export class CatalogSelectionError extends Error {
	/** Catalog namespace that groups these exact entries. */
	readonly namespace: string;
	/** Stable lookup or correlation key within the owning contract. */
	readonly key: PropertyKey;

	/** Identify the missing authored key and the catalog label used by the caller. */
	constructor(namespace: string, key: PropertyKey) {
		super(`Catalog ${JSON.stringify(namespace)} does not contain key ${String(key)}.`);
		this.name = 'CatalogSelectionError';
		this.namespace = namespace;
		this.key = key;
	}
}

/** Return whether a value is a catalog or catalog selection. */
export function is(value: unknown): value is CatalogLike {
	return isRoot(value) || isSelection(value);
}

/** Return whether a value is a named source catalog. */
export function isRoot(value: unknown): value is Catalog {
	return typeof value === 'object' && value !== null && catalogMetadata.has(value);
}

/** Return whether a value is a catalog selection. */
export function isSelection(value: unknown): value is CatalogSelection {
	return typeof value === 'object' && value !== null && selectionMetadata.has(value);
}

/** Return hidden metadata for a named source catalog. */
export function metadata<Entry extends CatalogEntryIdentity>(value: Catalog<Entry>): CatalogMetadata<Entry>;
/** Return hidden metadata for a catalog selection. */
export function metadata<Entry extends CatalogEntryIdentity>(
	value: CatalogSelection<Entry>,
): CatalogSelectionMetadata<Entry>;
/** Return hidden metadata when the precise catalog kind is not statically known. */
export function metadata<Entry extends CatalogEntryIdentity>(
	value: CatalogLike<Entry>,
): CatalogMetadata<Entry> | CatalogSelectionMetadata<Entry>;
/** Read hidden metadata after runtime narrowing of a catalog or selection. */
export function metadata(value: CatalogLike): CatalogMetadata | CatalogSelectionMetadata {
	if (isRoot(value)) return getCatalogMetadata(value);
	if (isSelection(value)) return getSelectionMetadata(value);
	throw new TypeError('Value is not a catalog or catalog selection.');
}

/**
 * Validate each flattened candidate before passing its trusted identity to the consumer.
 *
 * @internal
 */
function visit<Entry extends CatalogEntryIdentity>(
	input: DefinitionInput<Entry>,
	accept: (entry: Entry) => void,
): void {
	visitUnknown(input, (entry) => {
		assertEntry(entry);
		accept(entry as Entry);
	});
}

/**
 * Flatten arrays with an explicit stack to avoid recursion depth limits.
 * Exit frames remove an array from the current ancestry after its children are
 * visited. This rejects cycles while allowing the same array in separate branches.
 * Reverse pushes preserve the caller's left-to-right order; holes and accessors reject.
 *
 * @internal
 */
function visitUnknown(input: unknown, accept: (entry: unknown) => void): void {
	const pending: Array<{ value: unknown; exit?: boolean }> = [{ value: input }];
	const ancestors = new WeakSet<object>();
	while (pending.length > 0) {
		const frame = pending.pop()!;
		const current = frame.value;
		if (Array.isArray(current)) {
			if (frame.exit) {
				ancestors.delete(current);
				continue;
			}
			if (ancestors.has(current)) throw new TypeError('Catalog composition cannot contain a cyclic array.');
			ancestors.add(current);
			pending.push({ value: current, exit: true });
			for (let index = current.length - 1; index >= 0; index--) {
				const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
				if (descriptor === undefined || !('value' in descriptor)) {
					throw new TypeError('Catalog composition arrays require own data entries without holes.');
				}
				pending.push({ value: descriptor.value });
			}
			continue;
		}
		if (isRoot(current)) {
			for (const entry of getCatalogMetadata(current).entries) accept(entry);
			continue;
		}
		if (isSelection(current)) {
			for (const entry of getSelectionMetadata(current).entries) accept(entry);
			continue;
		}
		accept(current);
	}
}

/**
 * Publish an enumerable definition key that cannot be reassigned or deleted.
 *
 * @internal
 */
function defineEntry(
	target: Record<PropertyKey, CatalogEntryIdentity>,
	key: string,
	entry: CatalogEntryIdentity,
): void {
	Object.defineProperty(target, key, {
		value: entry,
		enumerable: true,
		writable: false,
		configurable: false,
	});
}

/**
 * Require a non-empty catalog label for lookup and selection diagnostics.
 *
 * @internal
 */
function assertNamespace(namespace: string): void {
	if (namespace.trim().length === 0) throw new TypeError('Catalog namespace cannot be empty.');
}

/**
 * Read only own data fields and require the identity fields used by catalog indexes.
 *
 * @internal
 */
function assertEntry(value: unknown, key?: string): asserts value is CatalogEntryIdentity {
	if (!isEntry(value)) {
		throw new TypeError(
			`${key ? `Catalog entry ${JSON.stringify(key)}` : 'Catalog entry'} must have string id and kind.`,
		);
	}
	if (value.id.length === 0) throw new TypeError('Catalog entry id cannot be empty.');
	if (value.kind.length === 0) throw new TypeError(`Catalog entry ${JSON.stringify(value.id)} kind cannot be empty.`);
}

/**
 * Classify identity from own data descriptors without invoking id/kind getters.
 *
 * @internal
 */
function isEntry(value: unknown): value is CatalogEntryIdentity {
	if (typeof value !== 'object' || value === null) return false;
	const id = Object.getOwnPropertyDescriptor(value, 'id');
	const kind = Object.getOwnPropertyDescriptor(value, 'kind');
	return id !== undefined && 'value' in id && typeof id.value === 'string' &&
		kind !== undefined && 'value' in kind && typeof kind.value === 'string';
}

/**
 * Keep one exact imported object as the owner of each stable ID.
 *
 * @internal
 */
function assertIdOwnership(
	owners: Map<string, CatalogEntryIdentity>,
	entry: CatalogEntryIdentity,
): void {
	const owner = owners.get(entry.id);
	if (owner && owner !== entry) throw new CatalogConflictError(entry.id, owner, entry);
	owners.set(entry.id, entry);
}

/**
 * Read metadata registered by this module instance; foreign lookalikes are not catalogs.
 *
 * @internal
 */
function getCatalogMetadata<Entry extends CatalogEntryIdentity>(value: Catalog<Entry>): CatalogMetadata<Entry> {
	const metadata = catalogMetadata.get(value);
	if (metadata === undefined) throw new TypeError('Value is not a catalog.');
	return metadata as CatalogMetadata<Entry>;
}

/**
 * Read the registered subset metadata rather than trusting public record fields.
 *
 * @internal
 */
function getSelectionMetadata<Entry extends CatalogEntryIdentity>(
	value: CatalogSelection<Entry>,
): CatalogSelectionMetadata<Entry> {
	const metadata = selectionMetadata.get(value);
	if (metadata === undefined) throw new TypeError('Value is not a catalog selection.');
	return metadata as CatalogSelectionMetadata<Entry>;
}
export {
	assertEntry,
	assertIdOwnership,
	assertNamespace,
	catalogMetadata,
	defineEntry,
	getCatalogMetadata,
	getSelectionMetadata,
	isEntry,
	selectionMetadata,
	visit,
	visitUnknown,
};
