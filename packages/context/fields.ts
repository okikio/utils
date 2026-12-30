/** Forward fields to their owning instances without extending the lifetime chain. @module */
type Callable = (...args: never[]) => unknown;
/** Map context.method placeholders to the operation that receives each new view. @internal */
export const operations = new WeakMap<Callable, Callable>();

// A later extension can reuse forwarded class methods and read getters straight
// from their original receiver. Neither needs to retain the intervening views.
const forwarded = new WeakSet<Callable>();
const getterOwners = new WeakMap<Callable, object>();

// Track views weakly so the same forwarded function can serve many generations
// without retaining their fields or mistaking an explicit caller for a view.
const views = new WeakSet<object>();

/**
 * Build a view from newest to oldest. For request.with({ site: 'live' })
 * .with({ site: 'preview' }), the preview field is already present when we
 * reach the old site. Skip it before even asking for its descriptor.
 *
 * Copy own fields first, then inherited fields such as Counter.prototype.read.
 * Object spread would drop read and run getters during construction. A prototype
 * chain of views would retain every replaced page until the final view closes.
 */
export function copyFields(target: object, source: object, chain?: Callable): void {
	views.add(target);
	// Aliases on one source should share a function. A data-only extension
	// needs no table. This table is discarded as soon as the copy ends.
	let methods: Map<Callable, Callable> | undefined;
	let owner: object | null = source;
	while (owner && owner !== Object.prototype) {
		for (const key of Reflect.ownKeys(owner)) {
			if (Object.hasOwn(target, key)) continue;
			const field = Object.getOwnPropertyDescriptor(owner, key);
			if (!field) continue;
			if (!('value' in field)) {
				copyGetter(target, source, key, field);
				continue;
			}

			// Plain fields are shallow copies. Only functions can need a
			// different receiver when called from the new view.
			let value: unknown = field.value;
			if (value !== chain && needsReceiver(key, value)) {
				methods ??= new Map();
				value = methodFor(methods, target, source, value);
			}
			Object.defineProperty(target, key, { enumerable: field.enumerable, value });
		}
		owner = Object.getPrototypeOf(owner);
	}
}

/** Keep constructors intact. An ordinary method already points at its
 * original instance after the first copy, even on the thousandth extension. */
function needsReceiver(key: PropertyKey, value: unknown): value is Callable {
	return typeof value === 'function' && key !== 'constructor' && !forwarded.has(value as Callable);
}

/** Choose who supplies the receiver. A marked function reads fields from
 * the new view. An ordinary method still needs the original instance. */
function methodFor(
	methods: WeakMap<Callable, Callable> | Map<Callable, Callable>,
	target: object,
	source: object,
	fn: Callable,
): Callable {
	const known = methods.get(fn);
	if (known) return known;
	const operation = operations.get(fn);
	const result = operation ? attach(target, operation) : keepReceiver(source, fn);
	methods.set(fn, result);
	return result;
}

/** A detached call retains this particular view, even if another view overrides its fields. */
function attach(target: object, operation: Callable): Callable {
	function call(...args: never[]): unknown {
		return Reflect.apply(operation, undefined, [target, ...args]);
	}
	operations.set(call, operation);
	return call;
}

/** A detached counter.read() still needs the counter that owns #rows.
 * Wrap only calls. Reading properties and calling with new keep native behavior. */
function keepReceiver(source: object, fn: Callable): Callable {
	const handler: Receiver = { source, apply: invoke };
	const call = new Proxy(fn, handler);
	forwarded.add(call);
	return call;
}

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

/** Capture only the instance behind a getter. Capturing source here would
 * keep all earlier views and their replaced payloads alive through a chain. */
function copyGetter(target: object, source: object, key: PropertyKey, descriptor: PropertyDescriptor): void {
	const original = descriptor.get ? getterOwners.get(descriptor.get) ?? source : source;
	const read = lazyGetter(target, original, key);
	getterOwners.set(read, original);
	Object.defineProperty(target, key, { enumerable: descriptor.enumerable, get: read });
}

/** A getter may return a private method. Two instances can share the same
 * prototype function, so each getter needs its own receiver cache. */
function lazyGetter(target: object, original: object, key: PropertyKey): () => unknown {
	let methods: WeakMap<Callable, Callable> | undefined;
	return function read(): unknown {
		const value: unknown = Reflect.get(original, key, original);
		if (!needsReceiver(key, value)) return value;
		methods ??= new WeakMap();
		return methodFor(methods, target, original, value);
	};
}
