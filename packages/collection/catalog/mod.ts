/**
 * Keep one canonical set of imported definitions and select subsets without losing exact object identity. A map keyed only by strings can silently replace a permission or response with a different same-ID definition.
 *
 * Use a named catalog for public contracts, select a deployment subset, then compose compatible catalogs. get() resolves a stable ID while has() checks the exact imported object. Different objects with the same ID cause a conflict. The immutable catalog does not own a runtime connection or globally register its definitions.
 *
 * @example
 * ```ts
 * import * as catalog from '@okikio/collection/catalog';
 * const Read = Object.freeze({ id: 'asset.read', kind: 'permission' });
 * const Write = Object.freeze({ id: 'asset.write', kind: 'permission' });
 * const Assets = catalog.create('assets', { Read, Write });
 * const ReadOnly = catalog.select(Assets, ['Read']);
 * console.log(catalog.get(ReadOnly, 'asset.read') === Read);
 * console.log(catalog.has(ReadOnly, Write));
 * console.log(JSON.stringify(catalog.ids(ReadOnly)));
 * ```
 *
 * @module
 */

import * as record from '@okikio/collection/record';
import type {
	Catalog,
	CatalogDocument,
	CatalogEntryDocument,
	CatalogEntryIdentity,
	CatalogIds,
	CatalogLike,
	CatalogMetadata,
	CatalogSelection,
	CatalogSelectionMetadata,
	CatalogValidationIssue,
	CatalogValidationResult,
	DefinitionInput,
} from './types.ts';
import { immutableMap } from './map.ts';
import {
	assertEntry,
	assertIdOwnership,
	assertNamespace,
	CatalogConflictError,
	catalogMetadata,
	CatalogSelectionError,
	defineEntry,
	getCatalogMetadata,
	getSelectionMetadata,
	isEntry,
	isRoot,
	isSelection,
	metadata,
	selectionMetadata,
	visit,
	visitUnknown,
} from './entries.ts';

/**
 * Create an immutable record-shaped catalog for a domain namespace.
 *
 * Domain packages normally wrap this helper behind APIs such as
 * `problem.catalog()` or `resource.catalog()`.
 */
export function create<
	const Namespace extends string,
	const Entries extends Readonly<Record<PropertyKey, CatalogEntryIdentity>>,
>(namespace: Namespace, entries: Entries): Catalog<Entries[keyof Entries], Entries> {
	assertNamespace(namespace);
	record.assert(entries, 'catalog entries');

	const target = Object.create(null) as Record<PropertyKey, CatalogEntryIdentity>;
	const keys = Object.keys(entries);
	const orderedEntries: CatalogEntryIdentity[] = [];
	const keyByEntry = new Map<CatalogEntryIdentity, string>();
	const idOwners = new Map<string, CatalogEntryIdentity>();

	for (const key of keys) {
		if (typeof key !== 'string') {
			throw new TypeError('Catalog entry keys must be strings.');
		}

		const entry = entries[key];
		assertEntry(entry, key);
		assertIdOwnership(idOwners, entry);
		const previousKey = keyByEntry.get(entry);
		if (previousKey !== undefined) {
			throw new TypeError(
				`Catalog ${JSON.stringify(namespace)} assigns definition ${JSON.stringify(entry.id)} to both ${
					JSON.stringify(previousKey)
				} and ${JSON.stringify(key)}.`,
			);
		}
		defineEntry(target, key, entry);
		orderedEntries.push(entry);
		keyByEntry.set(entry, key);
	}

	const metadata: CatalogMetadata = Object.freeze({
		type: 'catalog',
		namespace,
		keys: Object.freeze(keys as string[]),
		entries: Object.freeze(orderedEntries),
		keyByEntry: immutableMap(keyByEntry),
		entryById: immutableMap(idOwners),
	});

	catalogMetadata.set(target, metadata);
	return Object.freeze(target) as Catalog<Entries[keyof Entries], Entries>;
}

/**
 * Flatten direct values, nested arrays, catalogs, and selections.
 *
 * The exact same object is deduplicated. Different objects sharing an ID are
 * rejected because stable IDs represent identity rather than semantic equality.
 */
export function values<Entry extends CatalogEntryIdentity>(
	input: DefinitionInput<Entry>,
): readonly Entry[] {
	const result: Entry[] = [];
	const seenObjects = new Set<Entry>();
	const idOwners = new Map<string, Entry>();

	visit(input, (entry) => {
		assertEntry(entry);
		const owner = idOwners.get(entry.id);
		if (owner && owner !== entry) throw new CatalogConflictError(entry.id, owner, entry);
		idOwners.set(entry.id, entry);
		if (seenObjects.has(entry)) return;
		seenObjects.add(entry);
		result.push(entry);
	});

	return Object.freeze(result);
}

/** Return whether one exact definition object belongs to a catalog or selection. */
export function has<Entry extends CatalogEntryIdentity>(source: CatalogLike<Entry>, entry: unknown): entry is Entry {
	return typeof entry === 'object' && entry !== null && metadata(source).keyByEntry.has(entry as Entry);
}

/** Resolve one stable identifier back to its exact trusted definition object. */
export function get<Entry extends CatalogEntryIdentity>(
	input: DefinitionInput<Entry>,
	id: string,
): Entry | undefined {
	if (isRoot(input) || isSelection(input)) return metadata(input).entryById.get(id) as Entry | undefined;
	return values(input).find((entry) => entry.id === id);
}

/** Project stable definition identifiers while preserving the source catalog keys. */
export function ids<
	const Entries extends Readonly<Record<PropertyKey, CatalogEntryIdentity>>,
>(source: Catalog<Entries[keyof Entries], Entries>): CatalogIds<Entries>;
/** Project stable definition identifiers from a key-preserving catalog selection. */
export function ids<
	Entry extends CatalogEntryIdentity,
	const Entries extends Readonly<Record<PropertyKey, Entry>>,
>(source: CatalogSelection<Entry, Entries>): CatalogIds<Entries>;
/** Build the immutable identifier projection after catalog-kind narrowing. */
export function ids(source: CatalogLike): Readonly<Record<string, string>> {
	const sourceMetadata = metadata(source);
	const values = source as unknown as Readonly<Record<string, CatalogEntryIdentity>>;
	const output: Record<string, string> = {};
	for (const key of sourceMetadata.keys) {
		Object.defineProperty(output, key, {
			configurable: false,
			enumerable: true,
			writable: false,
			value: values[key]!.id,
		});
	}
	return Object.freeze(output);
}

/**
 * Select a key-preserving subset from a catalog or an existing selection.
 *
 * A second selection can only narrow the current set. It keeps exact definition
 * identities and the original source catalog for provenance, without granting
 * access to a key omitted by the first selection.
 */
export function select<
	const Entries extends Readonly<Record<PropertyKey, CatalogEntryIdentity>>,
	const Keys extends readonly (keyof Entries & string)[],
>(
	source: Catalog<Entries[keyof Entries], Entries> | CatalogSelection<Entries[keyof Entries], Entries>,
	keys: Keys,
): CatalogSelection<Entries[Keys[number]], Pick<Entries, Keys[number]>> {
	type Entry = Entries[Keys[number]];
	const sourceMetadata = metadata(source);
	const original = isRoot(source) ? source : getSelectionMetadata(source).source;
	const target = Object.create(null) as Record<PropertyKey, Entry>;
	const selectedEntries: Entry[] = [];
	const keyByEntry = new Map<Entry, string>();
	const entryById = new Map<string, Entry>();
	const seenKeys = new Set<string>();

	for (const key of keys) {
		if (seenKeys.has(key)) continue;
		seenKeys.add(key);

		if (!Object.hasOwn(source, key)) throw new CatalogSelectionError(sourceMetadata.namespace, key);
		const entry = source[key];
		defineEntry(target, key, entry);
		selectedEntries.push(entry);
		keyByEntry.set(entry, key);
		entryById.set(entry.id, entry);
	}

	const selectedKeys = Object.freeze([...seenKeys]);
	const selectedMetadata: CatalogSelectionMetadata<Entry> = Object.freeze({
		type: 'selection',
		namespace: sourceMetadata.namespace,
		source: original,
		keys: selectedKeys,
		entries: Object.freeze(selectedEntries),
		keyByEntry: immutableMap(keyByEntry),
		entryById: immutableMap(entryById),
	});

	selectionMetadata.set(target, selectedMetadata);
	return Object.freeze(target) as CatalogSelection<Entries[Keys[number]], Pick<Entries, Keys[number]>>;
}

/** Compose definition inputs into a deterministic immutable entry list. */
export function compose<Entry extends CatalogEntryIdentity>(
	...inputs: readonly DefinitionInput<Entry>[]
): readonly Entry[] {
	return values(inputs);
}

/** Validate a definition input without throwing. */
export function validate(input: unknown): CatalogValidationResult {
	const issues: CatalogValidationIssue[] = [];
	const entries: CatalogEntryIdentity[] = [];
	const seenObjects = new Set<CatalogEntryIdentity>();
	const idOwners = new Map<string, CatalogEntryIdentity>();

	try {
		visitUnknown(input, (entry) => {
			if (!isEntry(entry)) {
				issues.push({ code: 'invalid-entry', message: 'Catalog input contains a value without string id and kind.' });
				return;
			}
			if (entry.id.length === 0) issues.push({ code: 'empty-id', message: 'Catalog entry id cannot be empty.' });
			if (entry.kind.length === 0) {
				issues.push({ code: 'empty-kind', message: 'Catalog entry kind cannot be empty.', id: entry.id });
			}
			const owner = idOwners.get(entry.id);
			if (owner && owner !== entry) {
				issues.push({
					code: 'duplicate-id',
					message: `Catalog identifier ${JSON.stringify(entry.id)} is owned by different objects.`,
					id: entry.id,
					first: owner,
					second: entry,
				});
			}
			idOwners.set(entry.id, entry);
			if (!seenObjects.has(entry)) {
				seenObjects.add(entry);
				entries.push(entry);
			}
		});
	} catch (error) {
		issues.push({
			code: 'invalid-entry',
			message: 'Catalog input could not be inspected as declared entries.',
			cause: error,
		});
	}

	return issues.length === 0
		? { valid: true, entries: Object.freeze(entries) }
		: { valid: false, issues: Object.freeze(issues) };
}

/** Create a JSON-safe deterministic projection for documentation and manifests. */
export function document(input: DefinitionInput<CatalogEntryIdentity>): CatalogDocument {
	if (isRoot(input)) return documentCatalog(getCatalogMetadata(input));
	if (isSelection(input)) return documentSelection(getSelectionMetadata(input));
	return Object.freeze({
		type: 'composition',
		entries: Object.freeze(values(input).map((entry, index) => documentEntry(String(index), entry))),
	});
}

/**
 * Describe source entries in authored order, retaining their catalog namespace.
 *
 * @internal
 */
function documentCatalog(metadata: CatalogMetadata): CatalogDocument {
	return Object.freeze({
		type: 'catalog',
		namespace: metadata.namespace,
		entries: Object.freeze(metadata.entries.map((entry) => documentEntry(metadata.keyByEntry.get(entry)!, entry))),
	});
}

/**
 * Describe only the selected entries; omitted source keys remain omitted.
 *
 * @internal
 */
function documentSelection(metadata: CatalogSelectionMetadata): CatalogDocument {
	return Object.freeze({
		type: 'selection',
		namespace: metadata.namespace,
		entries: Object.freeze(metadata.entries.map((entry) => documentEntry(metadata.keyByEntry.get(entry)!, entry))),
	});
}

/**
 * Project the authored key and public identity fields without serializing the runtime definition.
 *
 * @internal
 */
function documentEntry(key: string, entry: CatalogEntryIdentity): CatalogEntryDocument {
	return Object.freeze({
		key,
		id: entry.id,
		kind: entry.kind,
		...(entry.description !== undefined ? { description: entry.description } : {}),
	});
}

export type {
	Catalog,
	CatalogDocument,
	CatalogEntryDocument,
	CatalogEntryIdentity,
	CatalogEntryValue,
	CatalogIds,
	CatalogLike,
	CatalogMetadata,
	CatalogSelection,
	CatalogSelectionMetadata,
	CatalogValidationIssue,
	CatalogValidationResult,
	DefinitionEntry,
	DefinitionInput,
	ValuedCatalogEntry,
} from './types.ts';
export { CatalogConflictError, CatalogSelectionError, is, isRoot, isSelection, metadata } from './entries.ts';
