/**
 * Open a client when first needed, then close it when its owning scope ends.
 * A definition names the client's contract; an implementation supplies its constructor.
 * open(binding) joins those pieces with a default local lifetime. get(Definition)
 * borrows the value, so callers do not close the shared client independently.
 *
 * Declare dependencies when one client needs another. The collection detects missing
 * bindings and cycles before acquisition. It checks construction requirements once,
 * and caller-specific use requirements on every borrow, including cached values.
 * Use a caller Context when access or cancellation belongs to a particular request.
 * Remote work opens its own clients; live objects do not become portable JSON.
 *
 * @example
 * ```ts
 * import * as resource from '@okikio/capability/resource';
 * const Store = resource.define<{ read(id: string): string }>()({ id: 'store', description: 'Read one stored value.' });
 * const StoreLive = resource.implement(Store, { create: () => ({ read: (id) => `value:${id}` }) });
 * await using stores = await resource.open(StoreLive);
 * const store = await stores.get(Store);
 * console.log(store.read('asset-1'));
 * ```
 *
 * @module
 */
import * as recordCore from '@okikio/collection/record';
import * as catalogCore from '@okikio/collection/catalog';
import type {
	Catalog,
	CatalogEntryIdentity,
	CatalogSelection,
	DefinitionInput as CatalogDefinitionInput,
} from '@okikio/collection/catalog';
import * as requirement from '@okikio/capability/requirement';
import type { EnvironmentRequirement } from '@okikio/env';

import type {
	ResourceCollection,
	ResourceCollectionOptions,
	ResourceDefinition,
	ResourceDependencies,
	ResourceDocument,
	ResourceImplementation,
	ResourceImplementationAny,
	ResourceImplementationOptions,
	ResourceImplementationSet,
	ResourceOptions,
	ResourceValidationIssue,
	ResourceValidationResult,
	ResourceValue,
} from './types.ts';
import {
	DefinitionConflictError,
	DependencyCycleError,
	ImplementationConflictError,
	MissingImplementationError,
} from './errors.ts';
import { LiveCollection } from './collection.ts';
import { inspectors } from './inspect.ts';

/** Shared immutable empty dependency map used by definitions that declare no dependencies. */
const emptyDependencies = Object.freeze(Object.create(null)) as Readonly<Record<string, never>>;
/**
 * Define a provider-neutral resource when only static metadata is needed.
 *
 * Use the curried overload, `resource.define<ResourceValue>()({...})`, when dependent
 * implementations need the concrete resource value type.
 */
export function define<
	const Dependencies extends ResourceDependencies = Readonly<Record<string, never>>,
	const ResourceEnvironment extends EnvironmentRequirement | undefined = undefined,
	const Id extends string = string,
>(
	input: ResourceOptions<Dependencies, ResourceEnvironment, Id>,
): ResourceDefinition<unknown, Dependencies, ResourceEnvironment, Id>;
/** Define a typed resource directly. Use the curried form to infer typed dependencies. */
export function define<Value>(input: ResourceOptions): ResourceDefinition<Value>;
/** Define a resource with an explicit concrete value contract. */
export function define<ResourceValue>(): <
	const Dependencies extends ResourceDependencies = Readonly<Record<string, never>>,
	const ResourceEnvironment extends EnvironmentRequirement | undefined = undefined,
	const Id extends string = string,
>(
	input: ResourceOptions<Dependencies, ResourceEnvironment, Id>,
) => ResourceDefinition<ResourceValue, Dependencies, ResourceEnvironment, Id>;
/** Create the direct or curried resource-definition authoring function. */
export function define(
	input?: ResourceOptions<ResourceDependencies, EnvironmentRequirement | undefined>,
): ResourceDefinition | ((input: ResourceOptions) => ResourceDefinition) {
	if (input === undefined) return (next: ResourceOptions) => defineResource(next);
	return defineResource(input);
}

/**
 * Creates one normalized resource definition after validating static author input.
 *
 * The normalized value freezes direct dependencies and direct use requirements.
 * Reachable dependency requirements are derived separately for inspection; they
 * are never copied into this definition as eager admission requirements.
 *
 * @internal
 */
function defineResource<
	Dependencies extends ResourceDependencies,
	ResourceEnvironment extends EnvironmentRequirement | undefined,
>(
	input: ResourceOptions<Dependencies, ResourceEnvironment>,
): ResourceDefinition<unknown, Dependencies, ResourceEnvironment> {
	assertDefinitionInput(input);
	const dependencies = input.dependencies === undefined ? emptyDependencies : freezeRecord(input.dependencies);
	const requirements = input.requirements === undefined ? Object.freeze([]) : requirement.compose(input.requirements);
	return Object.freeze({
		kind: 'resource',
		id: input.id,
		description: input.description,
		dependencies,
		...(input.environment === undefined ? {} : { environment: input.environment }),
		requirements,
		...(input.failures === undefined ? {} : { failures: input.failures }),
		...(input.health === undefined ? {} : { health: Object.freeze({ ...input.health }) }),
		...(input.documentation === undefined ? {} : { documentation: Object.freeze({ ...input.documentation }) }),
	}) as ResourceDefinition<unknown, Dependencies, ResourceEnvironment>;
}

/** Create a named immutable resource catalog. */
export function catalog<
	const Namespace extends string,
	const Entries extends Readonly<Record<PropertyKey, ResourceDefinition>>,
>(namespace: Namespace, entries: Entries): Catalog<Entries[keyof Entries], Entries> {
	return catalogCore.create(namespace, entries);
}

/** Select an immutable key-preserving resource subset. */
export function select<
	const Entries extends Readonly<Record<PropertyKey, ResourceDefinition>>,
	const Keys extends readonly (keyof Entries & string)[],
>(
	source: Catalog<Entries[keyof Entries], Entries>,
	keys: Keys,
): CatalogSelection<Entries[Keys[number]], Pick<Entries, Keys[number]>> {
	return catalogCore.select(source, keys);
}

/** Compose resource definitions, catalogs, selections, and nested arrays. */
export function compose<Entry extends ResourceDefinition>(
	...inputs: readonly CatalogDefinitionInput<Entry>[]
): readonly Entry[] {
	return catalogCore.compose(...inputs);
}

/** Bind one host-specific constructor to one exact resource definition. */
export function implement<
	Resource extends ResourceDefinition,
	Value extends ResourceValue<Resource>,
	Host = unknown,
>(
	definition: Resource,
	input: ResourceImplementationOptions<Resource, Value, Host>,
): ResourceImplementation<Resource, Value, Host> {
	if (typeof input.create !== 'function') throw new TypeError('Resource implementation create must be a function.');
	const requirements = input.requirements === undefined ? Object.freeze([]) : requirement.compose(input.requirements);
	if (input.ownership !== undefined && input.ownership !== 'owned' && input.ownership !== 'borrowed') {
		throw new TypeError('Resource ownership must be owned or borrowed.');
	}
	return Object.freeze({ definition, requirements, ownership: input.ownership ?? 'owned', create: input.create });
}

/**
 * Assemble an explicit, import-safe universe of resource implementations.
 *
 * Repeating the same implementation object is harmless. A different
 * implementation for the same exact definition is rejected.
 */
export function implementations<const Implementations extends readonly ResourceImplementationAny[]>(
	...input: Implementations
): ResourceImplementationSet<Implementations> {
	const accepted: Implementations[number][] = [];
	const seenObjects = new Set<ResourceImplementationAny>();
	const byDefinition = new Map<ResourceDefinition, ResourceImplementationAny>();
	const byId = new Map<string, ResourceDefinition>();

	for (const implementation of input) {
		if (seenObjects.has(implementation)) continue;
		seenObjects.add(implementation);
		assertImplementation(implementation);

		const idOwner = byId.get(implementation.definition.id);
		if (idOwner !== undefined && idOwner !== implementation.definition) {
			throw new DefinitionConflictError(implementation.definition.id, idOwner, implementation.definition);
		}
		byId.set(implementation.definition.id, implementation.definition);

		const existing = byDefinition.get(implementation.definition);
		if (existing !== undefined && existing !== implementation) {
			throw new ImplementationConflictError(implementation.definition);
		}
		byDefinition.set(implementation.definition, implementation);
		accepted.push(implementation);
	}

	return Object.freeze({ implementations: Object.freeze(accepted) });
}

/** Validate a definition graph and, when supplied, implementation coverage. */
export function validate(
	input: CatalogDefinitionInput<ResourceDefinition> | ResourceImplementationSet,
): ResourceValidationResult {
	const issues: ResourceValidationIssue[] = [];
	const roots = isImplementationSet(input)
		? input.implementations.map((implementation) => implementation.definition)
		: catalogCore.values(input);
	const definitions = collectDefinitions(roots, issues);

	if (isImplementationSet(input)) {
		const seen = new Map<ResourceDefinition, ResourceImplementationAny>();
		for (const implementation of input.implementations) {
			const previous = seen.get(implementation.definition);
			if (previous !== undefined && previous !== implementation) {
				issues.push(Object.freeze({
					code: 'duplicate-implementation',
					message: `Resource ${JSON.stringify(implementation.definition.id)} has multiple implementations.`,
					definition: implementation.definition,
				}));
			}
			seen.set(implementation.definition, implementation);
		}
		for (const definition of definitions) {
			if (seen.has(definition)) continue;
			issues.push(Object.freeze({
				code: 'missing-implementation',
				message: `Resource ${JSON.stringify(definition.id)} has no implementation.`,
				definition,
				requiredBy: Object.freeze(findDependents(definition, definitions)),
			}));
		}
	}

	return issues.length === 0
		? Object.freeze({ valid: true, definitions: Object.freeze(definitions) })
		: Object.freeze({ valid: false, issues: Object.freeze(issues) });
}

/** Create deterministic, JSON-safe documentation for a resource graph. */
export function document(
	input: CatalogDefinitionInput<ResourceDefinition>,
	implementationSet?: ResourceImplementationSet,
): readonly ResourceDocument[] {
	const definitions = collectDefinitions(catalogCore.values(input), []);
	const available = implementationSet === undefined
		? undefined
		: new Set(implementationSet.implementations.map((implementation) => implementation.definition));

	return Object.freeze(definitions.map((definition): ResourceDocument => {
		const direct = Object.values(definition.dependencies);
		const transitive = collectTransitiveDependencies(definition);
		const environment = definition.environment?.fields.map((field) =>
			Object.freeze({
				key: field.key,
				reason: field.reason,
				requirementId: definition.environment!.id,
			})
		) ?? Object.freeze([]);
		return Object.freeze({
			id: definition.id,
			description: definition.description,
			dependencies: Object.freeze(direct.map((dependency) => dependency.id)),
			transitiveDependencies: Object.freeze(transitive.map((dependency) => dependency.id)),
			environment: Object.freeze([...environment]),
			requirements: requirement.document(definition.requirements),
			reachableRequirements: requirement.document(collectTransitiveRequirements(definition)),
			failures: ids(definition.failures),
			...(available === undefined ? {} : { implementationAvailable: available.has(definition) }),
			...(definition.health === undefined ? {} : { health: definition.health }),
			...(definition.documentation === undefined ? {} : { documentation: definition.documentation }),
		});
	}));
}

/** Collect every statically reachable requirement from a resource graph. */
export function reachable(
	input: CatalogDefinitionInput<ResourceDefinition>,
): readonly import('@okikio/capability/requirement').RequirementDefinition[] {
	const definitions = collectDefinitions(catalogCore.values(input), []);
	const inputs = definitions.map((definition) => definition.requirements);
	return inputs.length === 0 ? Object.freeze([]) : requirement.compose(inputs);
}

/**
 * Bind one resource collection to the current execution context.
 *
 * Every `get()` applies the exact resource definition's direct requirements
 * before borrowing the collection-owned value. This keeps actor authority at
 * use time even when the underlying value is cached and shared. Omitting allowed
 * permits every configured definition through this resolver. Capability.scope
 * instead requires an explicit allowlist whenever it lends a collection.
 */
export function scope<Allowed extends ResourceDefinition>(
	collection: ResourceCollection,
	ctx: import('@okikio/context').Context,
	allowed?: CatalogDefinitionInput<Allowed>,
): import('./types.ts').ResourceResolver<Allowed> {
	const definitions = allowed === undefined ? undefined : new Set(catalogCore.compose(allowed));
	return Object.freeze({
		has<ResourceDefinition extends Allowed>(definition: ResourceDefinition): boolean {
			return (definitions === undefined || definitions.has(definition)) && collection.has(definition);
		},
		async get<ResourceDefinition extends Allowed>(
			definition: ResourceDefinition,
		): Promise<ResourceValue<ResourceDefinition>> {
			if (definitions !== undefined && !definitions.has(definition)) {
				throw new MissingImplementationError(definition);
			}
			return await collection.get(ctx, definition);
		},
	});
}

/** Create one independently owned, lazy resource collection. */
export function create<Host>(
	implementationSet: ResourceImplementationSet,
	options: ResourceCollectionOptions<Host>,
): ResourceCollection {
	if (options.source !== undefined && options.environment !== undefined) {
		throw new TypeError('Resource source and parsed environment are mutually exclusive.');
	}
	const validation = validate(implementationSet);
	if (!validation.valid) throwValidationIssue(validation.issues[0]!);
	const collection = new LiveCollection(implementationSet, options);
	inspectors.set(collection, (maximum) => collection.inspect(maximum));
	return collection;
}

/**
 * Walk dependencies before dependents, retaining one entry per exact object.
 * The active path detects cycles; the ID map separately detects independently
 * authored lookalikes. Record either defect instead of recursing forever or
 * silently choosing one definition.
 *
 * @internal
 */
function collectDefinitions(
	roots: readonly ResourceDefinition[],
	issues: ResourceValidationIssue[],
): ResourceDefinition[] {
	const definitions: ResourceDefinition[] = [];
	const visited = new Set<ResourceDefinition>();
	const visiting: ResourceDefinition[] = [];
	const byId = new Map<string, ResourceDefinition>();

	/**
	 * Walk dependencies before adding their consumer. The active path detects a
	 * cycle; the completed set avoids visiting a shared dependency twice. These
	 * are separate sets because an already completed dependency is safe to reuse,
	 * while waiting on an ancestor would make acquisition wait on itself.
	 */
	const visit = (definition: ResourceDefinition): void => {
		const owner = byId.get(definition.id);
		if (owner !== undefined && owner !== definition) {
			issues.push(Object.freeze({
				code: 'duplicate-definition-id',
				message: `Resource identifier ${JSON.stringify(definition.id)} is owned by different definitions.`,
				id: definition.id,
				first: owner,
				second: definition,
			}));
			return;
		}
		byId.set(definition.id, definition);

		const cycleIndex = visiting.indexOf(definition);
		if (cycleIndex >= 0) {
			const path = Object.freeze([...visiting.slice(cycleIndex), definition]);
			issues.push(Object.freeze({
				code: 'dependency-cycle',
				message: `Resource dependency cycle detected: ${path.map((item) => item.id).join(' -> ')}`,
				path,
			}));
			return;
		}
		if (visited.has(definition)) return;

		visiting.push(definition);
		for (const dependency of Object.values(definition.dependencies)) visit(dependency);
		visiting.pop();
		visited.add(definition);
		definitions.push(definition);
	};

	for (const root of roots) visit(root);
	return definitions;
}

/**
 * Find direct dependents for a missing-implementation diagnostic; no acquisition runs.
 *
 * @internal
 */
function findDependents(target: ResourceDefinition, definitions: readonly ResourceDefinition[]): ResourceDefinition[] {
	return definitions.filter((definition) => Object.values(definition.dependencies).includes(target));
}

/**
 * Visit each reachable dependency once in discovery order for static documentation.
 * The seen set terminates repeated edges; graph validation owns cycle diagnostics.
 *
 * @internal
 */
function collectTransitiveDependencies(definition: ResourceDefinition): ResourceDefinition[] {
	const result: ResourceDefinition[] = [];
	const seen = new Set<ResourceDefinition>();
	const visit = (current: ResourceDefinition): void => {
		for (const dependency of Object.values(current.dependencies)) {
			if (seen.has(dependency)) continue;
			seen.add(dependency);
			result.push(dependency);
			visit(dependency);
		}
	};
	visit(definition);
	return result;
}

/** Collect requirements reachable from one resource and its dependency graph. */
function collectTransitiveRequirements(
	definition: ResourceDefinition,
): readonly import('@okikio/capability/requirement').RequirementDefinition[] {
	return reachable(definition);
}

/**
 * Flatten optional trusted definitions to public IDs without serializing runtime values.
 *
 * @internal
 */
function ids(input: CatalogDefinitionInput<CatalogEntryIdentity> | undefined): readonly string[] {
	return input === undefined ? Object.freeze([]) : Object.freeze(catalogCore.values(input).map((entry) => entry.id));
}

/** Snapshot dependency records without dropping any type-visible entry. @internal */
function freezeRecord<const RecordType extends Readonly<Record<string, Entry>>, Entry>(record: RecordType): RecordType {
	return recordCore.snapshot(record, 'resource dependencies');
}

/**
 * Check the resource discriminator and required definition fields before indexing providers.
 *
 * @internal
 */
function assertDefinitionInput(
	input: ResourceOptions<ResourceDependencies, EnvironmentRequirement | undefined>,
): void {
	if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(input.id)) {
		throw new TypeError(`Invalid resource id ${JSON.stringify(input.id)}.`);
	}
	if (input.description.trim().length === 0) throw new TypeError('Resource description cannot be empty.');
	if (input.dependencies !== undefined) recordCore.assert(input.dependencies, 'resource dependencies');
	for (const [key, dependency] of Object.entries(input.dependencies ?? {})) {
		if (key.length === 0) throw new TypeError('Resource dependency keys cannot be empty.');
		if (!isDefinition(dependency)) {
			throw new TypeError(`Resource dependency ${JSON.stringify(key)} is not a resource definition.`);
		}
	}
}

/**
 * Require an exact resource definition and callable factory before building a collection.
 *
 * @internal
 */
function assertImplementation(value: ResourceImplementationAny): void {
	if (!value || typeof value !== 'object' || !isDefinition(value.definition) || typeof value.create !== 'function') {
		throw new TypeError('Resource implementation must contain a definition and create function.');
	}
}

/**
 * Recognize the resource discriminator and descriptive fields; dependency
 * validation is separate, so this shape check is not a complete graph validator.
 *
 * @internal
 */
function isDefinition(value: unknown): value is ResourceDefinition {
	return typeof value === 'object' && value !== null &&
		(value as { kind?: unknown }).kind === 'resource' &&
		typeof (value as { id?: unknown }).id === 'string' &&
		typeof (value as { description?: unknown }).description === 'string';
}

/**
 * Distinguish implementation-set input from a definition/catalog input.
 * Individual factories and graph coverage are validated separately.
 *
 * @internal
 */
function isImplementationSet(value: unknown): value is ResourceImplementationSet {
	return typeof value === 'object' && value !== null &&
		Array.isArray((value as { implementations?: unknown }).implementations);
}

/**
 * Convert the first graph issue into its specific public error before creating
 * the runtime owner. Preserve exact definitions and cycle paths for diagnostics.
 *
 * @internal
 */
function throwValidationIssue(issue: ResourceValidationIssue): never {
	switch (issue.code) {
		case 'duplicate-definition-id':
			throw new DefinitionConflictError(issue.id, issue.first, issue.second);
		case 'duplicate-implementation':
			throw new ImplementationConflictError(issue.definition);
		case 'missing-implementation':
			throw new MissingImplementationError(issue.definition, issue.requiredBy);
		case 'dependency-cycle':
			throw new DependencyCycleError(issue.path);
	}
}

export type {
	ResourceCollection,
	ResourceCollectionOptions,
	ResourceCreateArguments,
	ResourceCreateArgumentsAny,
	ResourceCreateContext,
	ResourceDefinition,
	ResourceDependencies,
	ResourceDependencyValues,
	ResourceDocument,
	ResourceDocumentation,
	ResourceEnvironment,
	ResourceHealth,
	ResourceImplementation,
	ResourceImplementationAny,
	ResourceImplementationOptions,
	ResourceImplementationSet,
	ResourceOptions,
	ResourceResolver,
	ResourceValidationIssue,
	ResourceValidationResult,
	ResourceValue,
} from './types.ts';

export { open } from './open.ts';
export type { Opened, OpenOptions } from './open.ts';

export {
	CollectionDisposedError,
	DefinitionConflictError,
	DependencyCycleError,
	ImplementationConflictError,
	MissingImplementationError,
	UnavailableError,
} from './errors.ts';

export { inspect } from './inspect.ts';
export type { ResourceInspectionType } from './inspect.ts';
