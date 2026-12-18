/**
 * Describe a business announcement, then hand it to the component that accepts responsibility for it.
 * An effect definition names the announcement and its value rule. An occurrence is one fact,
 * such as “asset-1 was saved.” Creating an occurrence does not deliver it.
 *
 * Call emit() to wait for the configured recipient to accept that occurrence. A queue-backed
 * recipient can accept it now and deliver it later. Acceptance and downstream completion are
 * separate results; a diagnostic log proves neither.
 *
 * A stable key lets a recipient recognize repeated delivery. The recipient must implement that
 * check: the key alone cannot make an external write occur exactly once. Cancelling after
 * acceptance does not remove an occurrence the recipient already accepted.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as effect from '@okikio/capability/effect';
 * import * as schema from '@okikio/schema';
 * const Saved = effect.define({ id: 'asset.saved', value: schema.object({ id: schema.string() }) });
 * await using owner = context.create({ id: 'save' });
 * const accepted: string[] = [];
 * const ctx = effect.scope(owner, {
 *   effects: [Saved],
 *   emitter: { async emit(_ctx, occurrence) { accepted.push(occurrence.key); } },
 * });
 * await effect.emit(ctx, Saved, { id: 'asset-1' }, { key: 'save:asset-1' });
 * console.log(accepted.join(','));
 * ```
 *
 * @module
 */

export type {
	EffectCatalog,
	EffectContext,
	EffectCreateOptions,
	EffectDefinition,
	EffectDefinitions,
	EffectDrainOptions,
	EffectEmitter,
	EffectEncoded,
	EffectHandler,
	EffectOccurrence,
	EffectOptions,
	EffectOutbox,
	EffectOutboxOptions,
	EffectReceiptType,
	EffectRuntime,
	EffectScopeOptions,
	EffectSelection,
	EffectValue,
	EffectValueInput,
} from './types.ts';

export { observe } from './observe.ts';
export type { EffectObserver, ObserveOptions } from './observe.ts';

export {
	DuplicateEffectHandlerError,
	MissingEffectEmitterError,
	MissingEffectHandlerError,
	UndeclaredEffectError,
	UnknownEffectDefinitionError,
} from './errors.ts';
export { outbox } from './outbox.ts';
export {
	catalog,
	compose,
	create,
	decode,
	define,
	EffectEncodedSchema,
	emit,
	emitter,
	encode,
	implement,
	is,
	isOccurrence,
	scope,
	select,
} from './core.ts';
