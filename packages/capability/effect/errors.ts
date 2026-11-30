import type { EffectDefinition } from './types.ts';

/** Error raised when durable effect data references an unknown trusted definition. */
export class UnknownEffectDefinitionError extends TypeError {
	/** Stable identity used to correlate this contract or occurrence. */
	readonly id: string;

	/** Create this UnknownEffectDefinitionError from the explicit contract values supplied by its caller. */
	constructor(id: string) {
		super(`Unknown effect definition ${JSON.stringify(id)}.`);
		this.name = 'UnknownEffectDefinitionError';
		this.id = id;
	}
}

/** Error raised when runtime code emits an effect that was not declared by the execution scope. */
export class UndeclaredEffectError extends Error {
	/** Exact effect definition that the active execution did not declare. */
	readonly definition: EffectDefinition;

	/** Create one execution error for an undeclared effect announcement. */
	constructor(definition: EffectDefinition) {
		super(`Effect ${JSON.stringify(definition.id)} is not declared by this execution scope.`);
		this.name = 'UndeclaredEffectError';
		this.definition = definition;
	}
}

/** Error raised when effect emission has no configured authoritative owner. */
export class MissingEffectEmitterError extends Error {
	constructor() {
		super('Effect emission requires an explicit effect emitter for this execution scope.');
		this.name = 'MissingEffectEmitterError';
	}
}

/** Error raised when two implementations claim authority for the same effect definition. */
export class DuplicateEffectHandlerError extends TypeError {
	/** Exact effect definition claimed by more than one authoritative handler. */
	readonly definition: EffectDefinition;

	/** Create one configuration error for duplicate authoritative effect ownership. */
	constructor(definition: EffectDefinition) {
		super(`Effect ${JSON.stringify(definition.id)} has more than one authoritative handler.`);
		this.name = 'DuplicateEffectHandlerError';
		this.definition = definition;
	}
}

/** Error raised when an effect owner has no exact handler for a declared effect. */
export class MissingEffectHandlerError extends Error {
	/** Exact declared effect definition for which no authoritative handler exists. */
	readonly definition: EffectDefinition;

	/** Create one execution error for a declared effect with no accepting handler. */
	constructor(definition: EffectDefinition) {
		super(`Effect ${JSON.stringify(definition.id)} has no authoritative handler.`);
		this.name = 'MissingEffectHandlerError';
		this.definition = definition;
	}
}
