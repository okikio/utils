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

/** Only marked operations receive the newest view. Reuse ordinary receivers across extensions. */
function forward(target: object, source: object, fn: Callable): Callable {
	const operation = operations.get(fn);
	if (operation) {
		const call = (...args: never[]) => Reflect.apply(operation, undefined, [target, ...args]);
		operations.set(call, operation);
		return call;
	}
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
export function delegateProperties(target: object, source: object): void {
	views.add(target);
	let methods: WeakMap<Callable, Callable> | undefined;
	for (
		let owner: object | null = source;
		owner !== null && owner !== Object.prototype;
		owner = Object.getPrototypeOf(owner)
	) {
		for (const key of Reflect.ownKeys(owner)) {
			if (Object.hasOwn(target, key)) continue;
			const descriptor = Object.getOwnPropertyDescriptor(owner, key)!;
			const enumerable = descriptor.enumerable;
			if ('value' in descriptor) {
				const value: unknown = descriptor.value;
				if (typeof value !== 'function' || key === 'constructor' || forwarded.has(value as Callable)) {
					Object.defineProperty(target, key, { enumerable, value });
					continue;
				}
				methods ??= new WeakMap();
				Object.defineProperty(target, key, {
					enumerable,
					value: methodFor(methods, target, source, value as Callable),
				});
				continue;
			}
			const original = descriptor.get ? receivers.get(descriptor.get) ?? source : source;
			// Two inherited getters may return the same function on different private
			// instances. Keep their cached receivers independent across later views.
			let getters: WeakMap<Callable, Callable> | undefined;
			const read = (): unknown => {
				const value: unknown = Reflect.get(original, key, original);
				if (typeof value !== 'function' || key === 'constructor' || forwarded.has(value as Callable)) return value;
				getters ??= new WeakMap();
				return methodFor(getters, target, original, value as Callable);
			};
			receivers.set(read, original);
			Object.defineProperty(target, key, { enumerable, get: read });
		}
	}
}

/** Preserve method identity across aliases and repeated getter reads. */
function methodFor(methods: WeakMap<Callable, Callable>, target: object, source: object, fn: Callable): Callable {
	const known = methods.get(fn);
	if (known) return known;
	const result = forward(target, source, fn);
	methods.set(fn, result);
	return result;
}
