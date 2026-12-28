import * as requirement from '../requirement/mod.ts';
import * as context from '@okikio/context';
import { AsyncDisposableStack, asyncDispose, dispose, SuppressedError } from '@okikio/dispose';
import * as env from '@okikio/env';
import * as telemetry from '@okikio/telemetry/instrument';
import { CollectionDisposedError, DependencyCycleError, MissingImplementationError } from './errors.ts';
import { type ResourceInspectionType } from './mod.ts';
import type {
	ResourceCollection,
	ResourceCollectionOptions,
	ResourceCreateArgumentsAny,
	ResourceDefinition,
	ResourceImplementationAny,
	ResourceImplementationSet,
	ResourceValue,
} from './types.ts';

/**
 * Owns the internal live collection state used by the resource collection.
 *
 * ```text
 * collection.get(ctx, Resource)
 *        |
 *        +-- acquire declared dependencies first
 *        |
 *        +-- share one in-flight create() per definition
 *        |
 *        `-- remember acquired value and disposal order
 *
 * collection.dispose()
 *        `-- last acquired -> ... -> first acquired
 * ```
 *
 * Resource internals preserve exact definition identity, lazy dependency
 * acquisition, shared in-flight creation, and reverse-order disposal.
 *
 * @internal
 */
export class LiveCollection implements ResourceCollection {
	/** Fixed validated graph; map insertion order is the bounded report order. */
	readonly #implementationByDefinition: ReadonlyMap<ResourceDefinition, ResourceImplementationAny>;
	/** Borrowed parsed environment; never included in diagnostics. */
	readonly #environment: Readonly<Record<string, unknown>>;
	/** Borrowed lazy environment source. Inspection must not read it. */
	readonly #source: env.EnvironmentSourceInput | undefined;
	/** Borrowed native host capability supplied only to resource construction. */
	readonly #host: unknown;
	/** Collection-owned cancellation lifetime, separate from individual borrowers. */
	readonly #ctx: context.Owned;
	/** Host requirement interpreters used only for implementation-acquisition requirements. */
	readonly #requirementRuntime: import('../requirement/mod.ts').RequirementRuntime;
	/** Reverse acquisition cleanup; dependencies outlive their consumers. */
	readonly #resources = new AsyncDisposableStack();
	/** Single-flight creation promises; failures are removed so explicit subsequent use may retry. */
	readonly #acquisitions = new Map<ResourceDefinition, Promise<unknown>>();
	/** Successfully adopted values, including undefined; presence is checked independently of value. */
	readonly #values = new Map<ResourceDefinition, unknown>();
	/** A live object can be adopted by only one acquisition in this collection. */
	readonly #owners = new WeakMap<object, ResourceDefinition>();
	/** Cleanup failures from acquisitions still owned when collection disposal starts. */
	readonly #disposalFailures: unknown[] = [];
	/** Stops acquisition before joining all cleanup. Disposed is published only after cleanup settles. */
	#state: 'active' | 'disposing' | 'disposed' = 'active';
	/** All repeat disposers join the same cleanup outcome. */
	#disposalPromise: Promise<void> | undefined;

	/** Capture the validated graph and a child lifetime; providers stay lazy until get(). */
	constructor(set: ResourceImplementationSet, options: ResourceCollectionOptions<unknown>) {
		this.#implementationByDefinition = new Map(
			set.implementations.map((implementation) => [implementation.definition, implementation] as const),
		);
		this.#environment = options.environment ?? emptyEnvironment;
		this.#source = options.source;
		this.#host = options.host;
		this.#ctx = context.child(options.ctx);
		this.#requirementRuntime = options.requirements ??
			Object.freeze({ interpreters: Object.freeze({}), unknown: 'reject' as const });
		this.#resources.use(this.#ctx);
	}

	/** Read current ownership maps only; no provider calls, target validation, promises or values enter the report. */
	inspect(maximum: number): ResourceInspectionType {
		const resources: {
			readonly id: string;
			readonly state: 'configured' | 'acquiring' | 'ready' | 'releasing' | 'closed';
		}[] = [];
		for (const definition of this.#implementationByDefinition.keys()) {
			if (resources.length === maximum) break;
			let state: (typeof resources)[number]['state'];
			if (this.#state === 'disposed') state = 'closed';
			else if (this.#values.has(definition)) state = this.#state === 'disposing' ? 'releasing' : 'ready';
			else state = this.#acquisitions.has(definition) ? 'acquiring' : 'configured';
			resources.push(Object.freeze({ id: definition.id, state }));
		}
		return Object.freeze({
			state: this.#state,
			configured: this.#implementationByDefinition.size,
			capped: resources.length < this.#implementationByDefinition.size,
			resources: Object.freeze(resources),
		});
	}

	/**
	 * Check implementation coverage by exact definition identity, without acquiring a value.
	 *
	 * @internal
	 */
	has<Resource extends ResourceDefinition>(definition: Resource): boolean {
		return this.#implementationByDefinition.has(definition);
	}

	/**
	 * Check this borrower's direct requirements on every call, including cache hits.
	 * Borrower cancellation stops observation, not collection-owned creation shared
	 * with other borrowers. The returned value remains collection-owned.
	 *
	 * @internal
	 */
	async get<Resource extends ResourceDefinition>(
		ctx: import('@okikio/context').Context,
		definition: Resource,
	): Promise<ResourceValue<Resource>> {
		if (this.#state !== 'active') throw new CollectionDisposedError();
		context.check(ctx);
		if (!this.#implementationByDefinition.has(definition)) throw new MissingImplementationError(definition);

		// ResourceDefinition requirements belong to the borrower, not the cached value.
		// Reapply them for every public use so one actor cannot inherit another
		// actor's authority merely because the concrete resource already exists.
		if (definition.requirements.length > 0) {
			const governed = requirement.attach(ctx, definition.requirements);
			await requirement.check(governed, definition.requirements);
		}
		return await context.observe(ctx.signal, this.#resolve(definition, [])) as ResourceValue<Resource>;
	}

	/**
	 * Resolve a dependency through the ready cache or one shared acquisition.
	 * Check the current path for cycles before joining an existing acquisition,
	 * otherwise a cycle would wait on itself. Remove failed acquisitions to permit
	 * an explicit later retry; successful values stay owned until disposal.
	 *
	 * @internal
	 */
	async #resolve(definition: ResourceDefinition, path: readonly ResourceDefinition[]): Promise<unknown> {
		if (this.#state !== 'active') throw new CollectionDisposedError();
		if (this.#values.has(definition)) return this.#values.get(definition);

		const cycleIndex = path.indexOf(definition);
		if (cycleIndex >= 0) throw new DependencyCycleError([...path.slice(cycleIndex), definition]);

		const existing = this.#acquisitions.get(definition);
		if (existing !== undefined) return await existing;

		const acquisition = this.#createValue(definition, [...path, definition]);
		this.#acquisitions.set(definition, acquisition);
		try {
			return await acquisition;
		} catch (error) {
			this.#acquisitions.delete(definition);
			throw error;
		}
	}

	/**
	 * Acquire dependencies before constructing one resource under an owned child context.
	 *
	 * The collection resolves exact definition objects and registers resources in
	 * dependency order, so disposal can run in reverse order. Construction borrows
	 * the context view; registered cleanup belongs to this acquisition lifetime.
	 *
	 * @internal
	 */
	async #createValue(definition: ResourceDefinition, path: readonly ResourceDefinition[]): Promise<unknown> {
		return await telemetry.get(this.#ctx).span(
			'resource.acquire',
			{ resource: definition.id },
			() => this.#acquireValue(definition, path),
		);
	}
	/** Own creation and partial cleanup under the child context; the surrounding span only observes that lifetime. */
	async #acquireValue(definition: ResourceDefinition, path: readonly ResourceDefinition[]): Promise<unknown> {
		const implementation = this.#implementationByDefinition.get(definition);
		if (implementation === undefined) throw new MissingImplementationError(definition, path.slice(0, -1));

		const selected = selectEnvironment(definition, this.#environment, this.#source);
		const environment = selected instanceof Promise ? await selected : selected;
		if (this.#state !== 'active') throw new CollectionDisposedError();

		const dependencies: Record<string, unknown> = Object.create(null);
		// Resolve the declared dependency graph before calling this factory. The
		// resource stack then closes consumers before the values they borrowed.
		for (const [key, dependency] of Object.entries(definition.dependencies)) {
			dependencies[key] = await this.#resolve(dependency, path);
		}

		context.check(this.#ctx);
		const ownedCtx = context.child(this.#ctx);
		const registered = new WeakSet<object>();
		const borrowed = new Set(Object.values(dependencies));
		// Dependencies keep their original owner even when a derived definition
		// returns the exact same value. Explicit registration cannot steal it.
		const claim = <Value>(value: Value): boolean => {
			if ((typeof value !== 'object' || value === null) && typeof value !== 'function') return true;
			const object = value as object;
			if (borrowed.has(value)) throw new TypeError('A borrowed dependency cannot be adopted by its consumer.');
			if (registered.has(object)) return false;
			const previous = this.#owners.get(object);
			if (previous !== undefined && previous !== definition) {
				throw new TypeError(`Resource ${JSON.stringify(previous.id)} already owns this value.`);
			}
			registered.add(object);
			this.#owners.set(object, definition);
			return true;
		};
		const baseCtx = requirement.scope(ownedCtx, {
			interpreters: this.#requirementRuntime.interpreters,
			unknown: this.#requirementRuntime.unknown,
		});
		// Resource construction borrows the owned context lifetime. Wrapping its
		// ownership methods lets us distinguish a returned disposable that the
		// implementation already registered from one the collection must adopt.
		const resourceCtx = Object.freeze({
			...baseCtx,
			use<ResourceValue extends Disposable | AsyncDisposable | null | undefined>(value: ResourceValue): ResourceValue {
				return claim(value) ? ownedCtx.use(value) : value;
			},
			adopt<ResourceValue>(
				value: ResourceValue,
				dispose: (value: ResourceValue) => void | PromiseLike<void>,
			): ResourceValue {
				return claim(value) ? ownedCtx.adopt(value, dispose) : value;
			},
			defer(dispose: () => void | PromiseLike<void>): void {
				ownedCtx.defer(dispose);
			},
		}) as import('./types.ts').ResourceCreateContext;
		try {
			const createCtx = implementation.requirements.length === 0
				? resourceCtx
				: requirement.attach(resourceCtx, implementation.requirements);
			if (implementation.requirements.length > 0) await requirement.check(createCtx, implementation.requirements);
			const args = Object.freeze(
				{
					definition,
					dependencies: Object.freeze(dependencies),
					environment,
					host: this.#host,
					ctx: createCtx,
				} satisfies ResourceCreateArgumentsAny,
			);
			const value = await implementation.create(args);
			if (implementation.ownership === 'owned' && isDisposable(value) && !borrowed.has(value) && claim(value)) {
				ownedCtx.use(value);
			}

			if (this.#state !== 'active') {
				throw new CollectionDisposedError();
			}

			this.#resources.use(ownedCtx);
			this.#values.set(definition, value);
			return value;
		} catch (error) {
			try {
				await ownedCtx[asyncDispose]();
			} catch (cleanup) {
				const failure = new SuppressedError(
					cleanup,
					error,
					`Resource ${JSON.stringify(definition.id)} creation failed and cleanup also failed.`,
				);
				// A borrower can stop observing an acquisition before its cleanup
				// finishes. The disposing collection still owns that failure.
				if (this.#state !== 'active') this.#disposalFailures.push(failure);
				throw failure;
			}
			throw error;
		}
	}

	/**
	 * Stop acquisition and publish one join before synchronous abort observers run.
	 * Every disposer receives the same completion and cleanup failure.
	 *
	 * @internal
	 */
	[asyncDispose](): Promise<void> {
		if (this.#disposalPromise !== undefined) return this.#disposalPromise;
		const completion = Promise.withResolvers<void>();
		this.#disposalPromise = completion.promise;
		this.#state = 'disposing';
		context.cancel(this.#ctx, new CollectionDisposedError());
		void this.#dispose().then(completion.resolve, completion.reject);
		return completion.promise;
	}

	/**
	 * Join in-flight creations before releasing acquired lifetimes in reverse order.
	 * A borrower may already have stopped observing a failed acquisition; collection
	 * shutdown still reports the cleanup failure retained by that acquisition.
	 *
	 * @internal
	 */
	async #dispose(): Promise<void> {
		await Promise.allSettled([...this.#acquisitions.values()]);
		try {
			await this.#resources.disposeAsync();
		} catch (error) {
			this.#disposalFailures.push(error);
		} finally {
			this.#values.clear();
			this.#acquisitions.clear();
			this.#state = 'disposed';
		}
		if (this.#disposalFailures.length === 1) throw this.#disposalFailures[0];
		if (this.#disposalFailures.length > 1) {
			throw new AggregateError(this.#disposalFailures, 'Multiple resource lifetimes failed to clean up.');
		}
	}
}

/** Shared immutable empty environment map used by definitions that declare no environment fields. */
export const emptyEnvironment = Object.freeze(Object.create(null)) as Readonly<Record<string, never>>;

/**
 * Parse only this resource's declared fields from a raw source, or select them
 * from host-validated configuration. Parsed host values are borrowed; selecting
 * fields does not revalidate them or expose unrelated secrets to the factory.
 *
 * @internal
 */
export function selectEnvironment(
	definition: ResourceDefinition,
	environment: Readonly<Record<string, unknown>>,
	source: env.EnvironmentSourceInput | undefined,
): Readonly<Record<string, unknown>> | Promise<Readonly<Record<string, unknown>>> {
	if (definition.environment === undefined) return emptyEnvironment;
	if (source !== undefined) {
		const fields = Object.fromEntries(definition.environment.fields.map(({ key, field }) => [key, field]));
		return env.define(fields).parse(source);
	}
	const selected: Record<string, unknown> = Object.create(null);
	for (const field of definition.environment.fields) selected[field.key] = environment[field.key];
	return Object.freeze(selected);
}

/** Return whether a created value participates in explicit resource management. */
export function isDisposable(value: unknown): value is Disposable | AsyncDisposable {
	if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false;
	return typeof (value as Partial<AsyncDisposable>)[asyncDispose] === 'function' ||
		typeof (value as Partial<Disposable>)[dispose] === 'function';
}
