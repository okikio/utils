import type { ResourceDefinition } from './types.ts';

/**
 * An adapter could not acquire a declared runtime capability.
 *
 * Adapters use this for expected dependency outages. Configuration mistakes in
 * the static graph keep their separate error types; arbitrary programming errors
 * are not automatically relabelled as availability failures. The original cause
 * stays private so an HTTP host can return a safe retryable problem.
 */
export class UnavailableError extends Error {
	/** Exact capability whose adapter reported an availability failure. */
	readonly definition: ResourceDefinition;

	/** Retain the exact resource and private outage cause for host diagnostics. */
	constructor(definition: ResourceDefinition, options?: ErrorOptions) {
		super(`Resource ${JSON.stringify(definition.id)} is unavailable.`, options);
		this.name = 'UnavailableError';
		this.definition = definition;
	}
}

/** Error raised when two distinct definitions reuse one stable resource ID. */
export class DefinitionConflictError extends Error {
	/** Stable identity used to correlate this contract or occurrence. */
	readonly id: string;
	/** First operand or observation retained in this ordered pair. */
	readonly first: ResourceDefinition;
	/** Second operand or observation retained in this ordered pair. */
	readonly second: ResourceDefinition;

	/** Identify an ID assigned to different resource definition objects. */
	constructor(id: string, first: ResourceDefinition, second: ResourceDefinition) {
		super(`Resource identifier ${JSON.stringify(id)} is owned by different definition objects.`);
		this.name = 'DefinitionConflictError';
		this.id = id;
		this.first = first;
		this.second = second;
	}
}

/** Error raised when a collection receives two implementations for one definition. */
export class ImplementationConflictError extends Error {
	/** Exact declared contract object; an independently authored same-name object is not the same declaration. */
	readonly definition: ResourceDefinition;

	/** Identify the resource whose acquisition factory was configured more than once. */
	constructor(definition: ResourceDefinition) {
		super(`Resource ${JSON.stringify(definition.id)} has more than one implementation.`);
		this.name = 'ImplementationConflictError';
		this.definition = definition;
	}
}

/** Error raised when a reachable resource definition has no implementation. */
export class MissingImplementationError extends Error {
	/** Exact declared contract object; an independently authored same-name object is not the same declaration. */
	readonly definition: ResourceDefinition;
	/** Definitions that require the missing resource, used to explain the dependency path. */
	readonly requiredBy: readonly ResourceDefinition[];

	/** Retain the requested definition when a collection or allowlist cannot supply it. */
	constructor(definition: ResourceDefinition, requiredBy: readonly ResourceDefinition[] = []) {
		const suffix = requiredBy.length === 0
			? ''
			: `\nRequired by:\n${requiredBy.map((item) => `  ${item.id}`).join('\n')}`;
		super(`Missing resource implementation.\n\nResource:\n  ${definition.id}${suffix}`);
		this.name = 'MissingImplementationError';
		this.definition = definition;
		this.requiredBy = Object.freeze([...requiredBy]);
	}
}

/** Error raised for a cycle in the static resource dependency graph. */
export class DependencyCycleError extends Error {
	/** Source, route or expression path used to locate this value. */
	readonly path: readonly ResourceDefinition[];

	/** Retain the ordered dependency path that prevents lazy acquisition from completing. */
	constructor(path: readonly ResourceDefinition[]) {
		super(`Resource dependency cycle detected:\n${path.map((item) => item.id).join(' -> ')}`);
		this.name = 'DependencyCycleError';
		this.path = Object.freeze([...path]);
	}
}

/** Error raised when a disposing or disposed collection is used. */
export class CollectionDisposedError extends Error {
	constructor() {
		super('The resource collection is disposing or has already been disposed.');
		this.name = 'CollectionDisposedError';
	}
}
