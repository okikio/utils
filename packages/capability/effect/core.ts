import { encodeHex } from '@std/encoding/hex';
import * as codec from '@okikio/schema/codec';
import * as record from '@okikio/collection/record';
import * as catalogCore from '@okikio/collection/catalog';
import type { DefinitionInput as CatalogDefinitionInput } from '@okikio/collection/catalog';
import * as contextCore from '@okikio/context';
import type { Context } from '@okikio/context';
import * as schema from '@okikio/schema';
import * as wire from '@okikio/schema/wire';
import type {
	EffectCatalog,
	EffectContext,
	EffectCreateOptions,
	EffectDefinition,
	EffectEmitter,
	EffectEncoded,
	EffectHandler,
	EffectOccurrence,
	EffectOptions,
	EffectRuntime,
	EffectScopeOptions,
	EffectSelection,
	EffectValue,
	EffectValueInput,
} from './types.ts';
import {
	DuplicateEffectHandlerError,
	MissingEffectEmitterError,
	MissingEffectHandlerError,
	UndeclaredEffectError,
	UnknownEffectDefinitionError,
} from './errors.ts';

/** Process-local identity registry for occurrences created by this module instance. @internal */
const occurrences = new WeakSet<object>();

/** Define one immutable effect contract that code may announce. */
export function define<
	const Id extends string,
	ValueSchema extends import('./types.ts').EffectSchema,
>(input: EffectOptions<Id, ValueSchema>): EffectDefinition<Id, ValueSchema> {
	assertIdentifier(input.id);
	if (input.delivery !== undefined && input.delivery !== 'latest') throw new TypeError('Unknown effect delivery mode.');
	schema.assert(codec.input(input.value), 'effect value schema');
	return Object.freeze({
		kind: 'effect',
		id: input.id,
		...(input.description === undefined ? {} : { description: input.description }),
		value: input.value,
		...(input.delivery === undefined ? {} : { delivery: input.delivery }),
	});
}

/** Create a named immutable effect catalog. */
export function catalog<
	const Namespace extends string,
	const Entries extends Readonly<Record<PropertyKey, EffectDefinition>>,
>(
	namespace: Namespace,
	entries: Entries,
): EffectCatalog<Entries> {
	return catalogCore.create(namespace, entries);
}

/** Select a key-preserving effect catalog subset. */
export function select<
	const Entries extends Readonly<Record<PropertyKey, EffectDefinition>>,
	const Keys extends readonly (keyof Entries & string)[],
>(
	source: EffectCatalog<Entries>,
	keys: Keys,
): EffectSelection<Entries[Keys[number]], Pick<Entries, Keys[number]>> {
	return catalogCore.select(source, keys);
}

/** Compose effect definitions, catalogs, selections, and nested arrays. */
export function compose<Entry extends EffectDefinition>(
	...input: readonly CatalogDefinitionInput<Entry>[]
): readonly Entry[] {
	return catalogCore.compose(...input);
}

/**
 * Validate one payload and freeze its occurrence wrapper without delivering it.
 * Payload ownership follows the selected schema/codec; freezing the wrapper
 * does not recursively freeze arbitrary application values.
 */
export async function create<Effect extends EffectDefinition>(
	definition: Effect,
	value: EffectValueInput<Effect>,
	options: EffectCreateOptions,
): Promise<EffectOccurrence<Effect>> {
	assertDefinition(definition);
	assertKey(options.key);
	// The schema output is exact for `definition.value`, but TypeScript cannot
	// reduce `EffectValue<Effect>` through the generic definition property here.
	const parsed = await codec.read(definition.value, value) as EffectValue<Effect>;
	const occurrence: EffectOccurrence<Effect> = {
		kind: 'effect-occurrence',
		definition,
		key: options.key,
		value: parsed,
	};
	occurrences.add(occurrence);
	return Object.freeze(occurrence);
}

// Share only the marker. Each view still resolves its own recipient.
// TypeScript infers only the last overload through a higher-order function.
const deliver = contextCore.method(emit);
const emitBoth = deliver as typeof deliver & EffectContext['emit'];

/**
 * Create an unowned effect-aware view of an existing execution context.
 *
 * The returned scope borrows the parent context, emitter, and effect
 * declarations. It creates no hidden registry and owns no cleanup. Omitted
 * options preserve an existing effect view. Await view.emit to confirm acceptance.
 */
export function scope<Base extends import('@okikio/context').Context>(
	ctx: Base,
	options?: EffectScopeOptions,
): EffectContext<Base>;
/** Install the runtime on any request. The public overload keeps the caller's extra fields. */
export function scope(ctx: import('@okikio/context').Context, options?: EffectScopeOptions): EffectContext {
	const selected = options ?? (ctx as Context & Partial<EffectContext>).effects ?? { effects: [] };
	const effects = catalogCore.compose(selected.effects);
	if (selected.emitter !== undefined && typeof selected.emitter.emit !== 'function') {
		throw new TypeError('Effect emitter must provide emit().');
	}
	const runtime = Object.freeze(
		{
			...(selected.emitter === undefined ? {} : { emitter: selected.emitter }),
			effects,
		} satisfies EffectRuntime,
	);
	return contextCore.view(ctx, { effects: runtime, emit: emitBoth });
}

/**
 * Add local recipients to one caller's view. Keep existing deliveries with their
 * original emitter, including outboxes. A duplicate would redirect an existing
 * effect, so reject it before exposing the new view.
 */
export function add<Base extends Context>(ctx: Base, ...entries: readonly EffectHandler[]): EffectContext<Base> {
	const previous = (ctx as Base & Partial<EffectContext>).effects;
	if (!previous?.effects.length) return scope(ctx, handlers(...entries));
	const table = handlerTable(entries);
	for (const definition of previous.effects) {
		if (table.has(definition)) throw new DuplicateEffectHandlerError(definition);
	}
	const emitter: EffectEmitter = Object.freeze({
		async emit(caller: Context, occurrence: EffectOccurrence) {
			contextCore.check(caller);
			const local = table.get(occurrence.definition);
			if (local) return await local.accept(caller, occurrence);
			if (!previous.emitter) throw new MissingEffectEmitterError();
			await previous.emitter.emit(caller, occurrence);
		},
	});
	return scope(ctx, { effects: [...previous.effects, ...table.keys()], emitter });
}

/** Emit one already-created occurrence and wait until its exact owner accepts responsibility. */
export function emit<Effect extends EffectDefinition>(
	ctx: EffectContext,
	occurrence: EffectOccurrence<Effect>,
): Promise<EffectOccurrence<Effect>>;
/** Create and emit one occurrence as a convenience for ordinary call sites. */
export function emit<Effect extends EffectDefinition>(
	ctx: EffectContext,
	definition: Effect,
	value: EffectValueInput<Effect>,
	options?: EffectCreateOptions,
): Promise<EffectOccurrence<Effect>>;
/** Execute the emit overload and return the exact accepted occurrence. */
export async function emit<Effect extends EffectDefinition>(
	ctx: EffectContext,
	input: Effect | EffectOccurrence<Effect>,
	value?: EffectValueInput<Effect>,
	options?: EffectCreateOptions,
): Promise<EffectOccurrence<Effect>> {
	contextCore.check(ctx);
	const occurrence = isOccurrence(input) ? declared(ctx, input) : await createDeclared(
		ctx,
		input,
		value as EffectValueInput<Effect>,
		options ?? (input.delivery === 'latest' ? { key: 'latest' } : requireCreateOptions(options)),
	);
	const emitter = ctx.effects.emitter;
	if (emitter === undefined) throw new MissingEffectEmitterError();
	contextCore.check(ctx);
	await emitter.emit(ctx, occurrence);
	return occurrence;
}

/** Validate declaration membership for an already-created occurrence. */
function declared<Effect extends EffectDefinition>(
	ctx: EffectContext,
	occurrence: EffectOccurrence<Effect>,
): EffectOccurrence<Effect> {
	assertDeclared(ctx, occurrence.definition);
	return occurrence;
}

/** Validate declaration membership before schema work for the create-and-emit form. */
async function createDeclared<Effect extends EffectDefinition>(
	ctx: EffectContext,
	definition: Effect,
	value: EffectValueInput<Effect>,
	options: EffectCreateOptions,
): Promise<EffectOccurrence<Effect>> {
	assertDeclared(ctx, definition);
	const occurrence = await create(definition, value, options);
	contextCore.check(ctx);
	return occurrence;
}

/** Encode validated application output through its explicit wire direction. */
export async function encode(value: EffectOccurrence): Promise<EffectEncoded> {
	assertOccurrence(value);
	const parsed = await codec.write(value.definition.value, value.value);
	return Object.freeze({ id: value.definition.id, key: value.key, value: parsed });
}

/**
 * Stored form of one occurrence: the envelope an outbox or queue keeps.
 *
 * The envelope is stored data, so the reader keeps fields it does not know. A newer writer that adds a field, such as
 * a trace reference, does not make an older reader fail. `encode()` writes only `id`, `key` and `value`.
 */
export const EffectEncodedSchema: schema.ObjectReader<
	{
		readonly id: schema.JsonReader<string, string>;
		readonly key: schema.JsonReader<string, string>;
		readonly value: schema.JsonReader<unknown, unknown>;
	},
	'preserve'
> = wire.object({
	id: schema.string(),
	key: schema.string(),
	value: schema.unknown(),
});

/** Decode and validate a durable occurrence through trusted exact definitions. */
export async function decode<Entry extends EffectDefinition>(
	value: unknown,
	trusted: CatalogDefinitionInput<Entry>,
): Promise<EffectOccurrence<Entry>> {
	if (!isEncoded(value)) throw new TypeError('EffectEncoded effect must contain string id, key, and value fields.');
	const definition = catalogCore.compose(trusted).find((entry) => entry.id === value.id);
	if (definition === undefined) throw new UnknownEffectDefinitionError(value.id);
	return await create(definition, value.value as EffectValueInput<Entry>, { key: value.key });
}

/** Return whether a value is an effect occurrence created by this module instance. */
export function isOccurrence(value: unknown): value is EffectOccurrence {
	return typeof value === 'object' && value !== null && occurrences.has(value);
}

/** Return whether a value is an occurrence of one exact effect definition. */
export function is<Effect extends EffectDefinition>(
	value: unknown,
	definition: Effect,
): value is EffectOccurrence<Effect> {
	return isOccurrence(value) && value.definition === definition;
}

/** Validate one occurrence before durable encoding. */
function assertOccurrence(value: EffectOccurrence): void {
	if (!isOccurrence(value)) throw new TypeError('Value is not an effect occurrence.');
	assertKey(value.key);
}

/** Require create options for the convenience `emit()` overload. */
function requireCreateOptions(value: EffectCreateOptions | undefined): EffectCreateOptions {
	if (value === undefined) throw new TypeError('effect.emit() requires create options when given a definition.');
	return value;
}

/** Reject an effect that the current execution scope did not statically declare. */
function assertDeclared(ctx: EffectContext, definition: EffectDefinition): void {
	if (!ctx.effects.effects.includes(definition)) throw new UndeclaredEffectError(definition);
}

/** Recognize an effect-shaped definition; declaration membership separately checks exact object identity. */
function isDefinition(value: unknown): value is EffectDefinition {
	return typeof value === 'object' && value !== null &&
		(value as { readonly kind?: unknown }).kind === 'effect' &&
		typeof (value as { readonly id?: unknown }).id === 'string' &&
		typeof (value as { readonly value?: unknown }).value === 'object';
}

/** Validate one effect definition before creating runtime state. */
function assertDefinition(value: EffectDefinition): void {
	if (!isDefinition(value)) throw new TypeError('Effect occurrence must reference an effect definition.');
}

/**
 * Return whether a durable effect envelope is an inert ordinary data record.
 *
 * Descriptor inspection prevents accessor-backed transport values from running
 * caller code while the decoder is only classifying input.
 *
 * @internal
 */
function isEncoded(value: unknown): value is EffectEncoded {
	return record.is(value) && Object.hasOwn(value, 'value') &&
		!('issues' in EffectEncodedSchema['~standard'].validate(value));
}

/** Validate the caller-owned idempotency key. */
function assertKey(value: string): void {
	if (value.trim().length === 0) throw new TypeError('Effect key must not be empty.');
	if (value.length > 512) throw new TypeError('Effect key must not exceed 512 characters.');
}

/** Bind one effect to the callback that accepts it. Pass the result to effect.handlers for local
 * delivery or to the outbox for queued delivery. The implement name remains available. */
export function implement<Effect extends EffectDefinition>(
	definition: Effect,
	accept: EffectHandler<Effect>['accept'],
): EffectHandler<Effect> {
	assertDefinition(definition);
	if (typeof accept !== 'function') throw new TypeError('Effect handler must provide an acceptance function.');
	return Object.freeze({ definition, accept });
}

/**
 * Allow exactly the effects these callbacks accept. Reuse the options with effect.scope
 * or pass them as effects to capability.scope. Delivery runs in the caller's process.
 */
export function handlers(...entries: readonly EffectHandler[]): EffectScopeOptions {
	const recipient = emitter(...entries);
	return Object.freeze({ effects: Object.freeze(entries.map((entry) => entry.definition)), emitter: recipient });
}

/**
 * Create a direct effect emitter from exact handlers.
 *
 * Direct acceptance runs the handler before `emit()` resolves. Use this form
 * when producer and effect owner share one process and no durable handoff is
 * required.
 */
export function emitter(...handlers: readonly EffectHandler[]): EffectEmitter {
	const table = handlerTable(handlers);
	return Object.freeze({
		async emit(ctx: Context, occurrence: EffectOccurrence) {
			contextCore.check(ctx);
			const handler = table.get(occurrence.definition);
			if (handler === undefined) throw new MissingEffectHandlerError(occurrence.definition);
			await handler.accept(ctx, occurrence);
		},
	});
}

/** Build one exact-handler table and reject duplicate effect authority eagerly. */
function handlerTable(handlers: readonly EffectHandler[]): ReadonlyMap<EffectDefinition, EffectHandler> {
	const table = new Map<EffectDefinition, EffectHandler>();
	for (const handler of handlers) {
		assertDefinition(handler.definition);
		if (typeof handler.accept !== 'function') throw new TypeError('Effect handler must provide accept().');
		if (table.has(handler.definition)) throw new DuplicateEffectHandlerError(handler.definition);
		table.set(handler.definition, handler);
	}
	return table;
}

/** Derive one retry-stable outbox key from execution and logical effect identity. */
async function defaultIdentity(ctx: Context, occurrence: EffectOccurrence): Promise<string> {
	const tuple = JSON.stringify([ctx.idempotencyKey ?? ctx.id, occurrence.definition.id, occurrence.key]);
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tuple));
	return `effect-v1:${encodeHex(new Uint8Array(digest))}`;
}

/** Require positive bounded counts before they control queue or retry growth. */
function positiveInteger(value: number, name: string): number {
	if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${name} must be a positive safe integer.`);
	return value;
}

/** Reject an invalid stable effect identifier before it enters authoritative state. */
function assertIdentifier(id: string): void {
	if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(id)) throw new TypeError(`Invalid effect id ${JSON.stringify(id)}.`);
}
export { assertKey, defaultIdentity, handlerTable, positiveInteger };
