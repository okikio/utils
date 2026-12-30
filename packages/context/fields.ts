/** Forward fields to their owning instances without extending the lifetime chain. @module */
type Callable = (...args: never[]) => unknown;
/** Map context.method placeholders to the operation that receives each new view. @internal */
export const operations = new WeakMap<Callable, Callable>();

// A later extension can reuse already-bound class methods and read getters straight
// from their original receiver. Neither needs to retain the intervening views.
const forwarded = new WeakSet<Callable>();
const receivers = new WeakMap<Callable, object>();

// Track views weakly so the same forwarded function can serve many generations
// without retaining their fields or mistaking an explicit caller for a view.
const views = new WeakSet<object>();

interface Receiver extends ProxyHandler<Callable> {
	readonly source: object;
}

/** A view and a detached call need the original instance for private fields.
 * Respect a caller's own receiver, e.g. counter.read.call(anotherCounter).
 * Intercept only calls. The function's properties and construction stay native.
 */
function invoke(this: Receiver, fn: Callable, receiver: unknown, args: unknown[]): unknown {
	if (receiver === undefined || (typeof receiver === 'object' && receiver !== null && views.has(receiver))) {
		return Reflect.apply(fn, this.source, args);
	}
	return Reflect.apply(fn, receiver, args);
}

/** A detached call retains this particular view, even if another view overrides its fields. */
function attach(target: object, operation: Callable): Callable {
	function call(...args: never[]): unknown {
		return Reflect.apply(operation, undefined, [target, ...args]);
	}
	operations.set(call, operation);
	return call;
}

/** Only marked operations receive the newest view. Reuse ordinary receivers across extensions. */
function forward(target: object, source: object, fn: Callable): Callable {
	// Only method() tokens and previously attached operations are keys. An
	// ordinary copy of the same callback still uses its original receiver.
	const operation = operations.get(fn);
	if (operation) return attach(target, operation);
	const handler: Receiver = { source, apply: invoke };
	const call = new Proxy(fn, handler);
	forwarded.add(call);
	return call;
}

/**
 * Copy ordinary data once. Spread would eagerly read getters and drop prototype
 * methods, and inheriting through every extension would keep the whole chain alive.
 * Walk extension fields first so they win over older fields. For a getter such as
 * counter.total, remember the instance that owns its private data. A later view
 * can then read it directly, without retaining the earlier view as a receiver.
 */
export function delegateProperties(target: object, source: object, chain?: Callable): void {
	views.add(target);
	// This alias table dies when one copy finishes. Only the cache used by a
	// live getter below needs weak keys for functions returned over time.
	let methods: Map<Callable, Callable> | undefined;
	for (
		let owner: object | null = source;
		owner !== null && owner !== Object.prototype;
		owner = Object.getPrototypeOf(owner)
	) {
		for (const key of Reflect.ownKeys(owner)) {
			if (Object.hasOwn(target, key)) continue;
			// A descriptor tells us whether this is data or executable code without
			// running a getter. Skip shadowed fields before inspecting their descriptors.
			const descriptor = Object.getOwnPropertyDescriptor(owner, key)!;
			const enumerable = descriptor.enumerable;
			if ('value' in descriptor) {
				const value: unknown = descriptor.value;
				if (
					value === chain || typeof value !== 'function' || key === 'constructor' || forwarded.has(value as Callable)
				) {
					Object.defineProperty(target, key, { enumerable, value });
					continue;
				}
				methods ??= new Map();
				Object.defineProperty(target, key, {
					enumerable,
					value: methodFor(methods, target, source, value as Callable),
				});
				continue;
			}
			// Reading a getter while extending could run user code. Defer it.
			delegateGetter(target, source, key, descriptor);
		}
	}
}

/** Capture only the instance behind a getter. Capturing source here would
 * keep all earlier views and their replaced payloads alive through a chain. */
function delegateGetter(target: object, source: object, key: PropertyKey, descriptor: PropertyDescriptor): void {
	const original = descriptor.get ? receivers.get(descriptor.get) ?? source : source;
	const read = getterFor(target, original, key);
	receivers.set(read, original);
	Object.defineProperty(target, key, { enumerable: descriptor.enumerable, get: read });
}

/** A getter may return a private method. Two instances can share the same
 * prototype function, so each getter needs its own receiver cache. */
function getterFor(target: object, original: object, key: PropertyKey): () => unknown {
	let getters: WeakMap<Callable, Callable> | undefined;
	return function read(): unknown {
		const value: unknown = Reflect.get(original, key, original);
		if (typeof value !== 'function' || key === 'constructor' || forwarded.has(value as Callable)) return value;
		getters ??= new WeakMap();
		return methodFor(getters, target, original, value as Callable);
	};
}

/** Preserve method identity across aliases and repeated getter reads. */
function methodFor(
	methods: WeakMap<Callable, Callable> | Map<Callable, Callable>,
	target: object,
	source: object,
	fn: Callable,
): Callable {
	const known = methods.get(fn);
	if (known) return known;
	const result = forward(target, source, fn);
	methods.set(fn, result);
	return result;
}
