/**
 * Declare permissions for browser and service contracts without importing execution contexts.
 *
 * A declaration names an action and optionally validates its target. It never
 * authenticates an actor or contacts a provider. The main facade re-exports
 * these same functions and owns explicit runtime evaluation through scope().
 *
 * @module
 */
import * as catalogCore from '@okikio/collection/catalog';
import type { DefinitionInput as CatalogDefinitionInput } from '@okikio/collection/catalog';
import * as requirement from '@okikio/capability/requirement/definition';
import * as schema from '@okikio/schema';
import type {
	PermissionCatalog,
	PermissionDefinition,
	PermissionIds,
	PermissionOptions,
	PermissionRequirement,
	PermissionRequirementCatalog,
	PermissionSelection,
} from './types.ts';

/** Exact permission definitions admitted by this package instance. */
const definitions = new WeakSet<object>();

/** Define one immutable permission contract without starting a policy provider. */
export function define<
	const Id extends string,
	TargetSchema extends import('./types.ts').PermissionSchema | undefined = undefined,
>(input: PermissionOptions<Id, TargetSchema>): PermissionDefinition<Id, TargetSchema> {
	assertIdentifier(input.id);
	if (input.target !== undefined) schema.assert(input.target, 'permission target schema');
	const definition = Object.freeze({
		kind: 'permission',
		id: input.id,
		...(input.description === undefined ? {} : { description: input.description }),
		...(input.target === undefined ? {} : { target: input.target }),
	}) as PermissionDefinition<Id, TargetSchema>;
	definitions.add(definition);
	return definition;
}

/** Return whether this exact permission was created by define() in this package instance. */
export function is(value: unknown): value is PermissionDefinition {
	return typeof value === 'object' && value !== null && definitions.has(value);
}

/** Create a named immutable permission catalog. */
export function catalog<
	const Namespace extends string,
	const Entries extends Readonly<Record<PropertyKey, PermissionDefinition>>,
>(
	namespace: Namespace,
	entries: Entries,
): PermissionCatalog<Entries> {
	return catalogCore.create(namespace, entries);
}

/** Select a key-preserving permission catalog subset. */
export function select<
	const Entries extends Readonly<Record<PropertyKey, PermissionDefinition>>,
	const Keys extends readonly (keyof Entries & string)[],
>(
	source: PermissionCatalog<Entries>,
	keys: Keys,
): PermissionSelection<Entries[Keys[number]], Pick<Entries, Keys[number]>> {
	return catalogCore.select(source, keys);
}

/** Compose permission definitions, catalogs, selections, and nested arrays. */
export function compose<Entry extends PermissionDefinition>(
	...input: readonly CatalogDefinitionInput<Entry>[]
): readonly Entry[] {
	const composed = catalogCore.compose(...input);
	for (const definition of composed) {
		if (!is(definition)) throw new TypeError('Expected a permission created by define().');
	}
	return composed;
}

/** Return whether one exact permission definition belongs to a source catalog or selection. */
export function has<Entry extends PermissionDefinition>(
	source: import('@okikio/collection/catalog').CatalogLike<Entry>,
	definition: unknown,
): definition is Entry {
	return catalogCore.has(source, definition);
}

/** Resolve one stable permission ID back to an exact trusted definition. */
export function get<Entry extends PermissionDefinition>(
	input: CatalogDefinitionInput<Entry>,
	id: string,
): Entry | undefined {
	return catalogCore.get(input, id);
}

/** Project stable permission identifiers while preserving catalog keys. */
export function ids<const Entries extends Readonly<Record<PropertyKey, PermissionDefinition>>>(
	source: PermissionCatalog<Entries>,
): PermissionIds<Entries>;
/** Project stable permission identifiers from a key-preserving selection. */
export function ids<
	Entry extends PermissionDefinition,
	const Entries extends Readonly<Record<PropertyKey, Entry>>,
>(source: PermissionSelection<Entry, Entries>): PermissionIds<Entries>;
/** Build the permission identifier projection after catalog-kind narrowing. */
export function ids(
	source: import('@okikio/collection/catalog').CatalogLike<PermissionDefinition>,
): Readonly<Record<string, string>> {
	return catalogCore.ids(source as never);
}

/** Contribute the `require` requirement for one permission definition. */
export function require(definition: PermissionDefinition): PermissionRequirement {
	if (!is(definition)) throw new TypeError('Expected a permission created by define().');
	return requirement.define({ family: 'permission', action: 'require', definition });
}

/** Derive a complete key-preserving `require` catalog from canonical permissions. */
export function requirements<const Entries extends Readonly<Record<PropertyKey, PermissionDefinition>>>(
	source: PermissionCatalog<Entries>,
): PermissionRequirementCatalog<Entries>;
/** Derive a key-preserving `require` catalog from a permission selection. */
export function requirements<
	Entry extends PermissionDefinition,
	const Entries extends Readonly<Record<PropertyKey, Entry>>,
>(source: PermissionSelection<Entry, Entries>): PermissionRequirementCatalog<Entries>;
/** Project permission definitions into memoized generic requirements. */
export function requirements(
	source: import('@okikio/collection/catalog').CatalogLike<PermissionDefinition>,
): PermissionRequirementCatalog<Readonly<Record<string, PermissionDefinition>>> {
	return requirement.catalog(source as never, {
		family: 'permission',
		action: 'require',
	}) as unknown as PermissionRequirementCatalog<Readonly<Record<string, PermissionDefinition>>>;
}

/** Reject an invalid stable permission identifier before it enters authoritative state. */
function assertIdentifier(id: string): void {
	if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(id)) throw new TypeError(`Invalid permission id ${JSON.stringify(id)}.`);
}
