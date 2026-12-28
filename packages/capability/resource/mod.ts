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
 * const Store = resource.define<{ read(id: string): string }>({
 *   id: 'store',
 *   description: 'Read one stored value.',
 * });
 * const StoreLive = resource.handler(Store, () => ({ read: (id: string) => `value:${id}` }));
 * await using stores = await resource.open(StoreLive);
 * const store = await stores.get(Store);
 * console.log(store.read('asset-1'));
 * ```
 *
 * @module
 */
import * as recordCore from '@okikio/collection/record';
import * as catalogCore from '@okikio/collection/catalog';
import type { Catalog, CatalogSelection, DefinitionInput as CatalogDefinitionInput } from '@okikio/collection/catalog';
import * as requirement from '../requirement/mod.ts';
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
import {
	collectDefinitions,
	collectTransitiveDependencies,
	collectTransitiveRequirements,
	findDependents,
	freezeRecord,
	ids,
} from './dependencies.ts';

/** Shared immutable empty dependency map used by definitions that declare no dependencies. */
const emptyDependencies = Object.freeze(Object.create(null)) as Readonly<Record<string, never>>;
/**
 * Define a provider-neutral resource when only static metadata is needed.
 *
 * Pass options directly to `resource.define<Value>(options)` for a typed resource.
 * Use `resource.define<Value>()(options)` to also infer dependencies or a literal ID.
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

/**
 * Bind a lazy factory to the collection that owns its cleanup. The first get
 * creates the value. Later callers still pass the definition's use checks.
 */
export function handler<Resource extends ResourceDefinition, Value extends ResourceValue<Resource>, Host = unknown>(
	definition: Resource,
	create: ResourceImplementationOptions<Resource, Value, Host>['create'],
): ResourceImplementation<Resource, Value, Host> {
	return implement(definition, { create });
}

/**
 * Lend an existing value to a collection without transferring cleanup.
 * Its original owner must keep it open until all borrowers have finished.
 */
export function borrow<Resource extends ResourceDefinition, Value extends ResourceValue<Resource>>(
	definition: Resource,
	value: Value,
): ResourceImplementation<Resource, Value> {
	return implement(definition, { ownership: 'borrowed', create: () => value });
}

/**
 * Supply no clients to an adapter that takes a collection. No owner or pool is created.
 * Every lookup fails with the same error as an unbound resource in a live collection.
 */
export function empty(): ResourceCollection {
	return Object.freeze({
		has: () => false,
		async get(_ctx: import('@okikio/context').Context, definition: ResourceDefinition): Promise<never> {
			throw new MissingImplementationError(definition);
		},
		async [Symbol.asyncDispose]() {},
	});
}

/** Bind a constructor when it needs its own requirements or ownership setting. */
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
export { reachable } from './dependencies.ts';
