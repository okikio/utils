/**
 * A read-only `Map` view that catalogs return, so callers can read entries but never change them.
 *
 * @module
 */

/**
 * Expose read-only lookup and iteration without leaking a mutable Map.
 * Freezing a native Map does not prevent set/delete; this facade copies the map
 * and exposes only ReadonlyMap operations. Definition values remain borrowed.
 *
 * @internal
 */
class ImmutableMap<Key, Value> implements ReadonlyMap<Key, Value> {
	/** Owned snapshot of the index; its values still refer to the original definitions. */
	readonly #source: ReadonlyMap<Key, Value>;

	constructor(source: ReadonlyMap<Key, Value>) {
		this.#source = new Map(source);
		Object.freeze(this);
	}

	get size(): number {
		return this.#source.size;
	}

	/**
	 * Look up a key without copying its borrowed value.
	 *
	 * @internal
	 */
	get(key: Key): Value | undefined {
		return this.#source.get(key);
	}

	/**
	 * Check membership without exposing the backing map.
	 *
	 * @internal
	 */
	has(key: Key): boolean {
		return this.#source.has(key);
	}

	/**
	 * Visits catalog entries in deterministic insertion order so derived artifacts remain stable.
	 *
	 * @internal
	 */
	forEach(callback: (value: Value, key: Key, map: ReadonlyMap<Key, Value>) => void, thisArgument?: unknown): void {
		for (const [key, value] of this.#source) callback.call(thisArgument, value, key, this);
	}

	/**
	 * Iterate key/value pairs in the source map's insertion order.
	 *
	 * @internal
	 */
	entries(): MapIterator<[Key, Value]> {
		return this.#source.entries();
	}

	/**
	 * Iterate keys in the source map's insertion order.
	 *
	 * @internal
	 */
	keys(): MapIterator<Key> {
		return this.#source.keys();
	}

	/**
	 * Returns definition values in deterministic insertion order.
	 *
	 * @internal
	 */
	values(): MapIterator<Value> {
		return this.#source.values();
	}

	/**
	 * Returns the native iterator view used by synchronous iteration protocols.
	 *
	 * @internal
	 */
	[Symbol.iterator](): MapIterator<[Key, Value]> {
		return this.entries();
	}
}
/**
 * Copy a map into a facade whose runtime API offers no mutation methods.
 *
 * @internal
 */
export function immutableMap<Key, Value>(source: ReadonlyMap<Key, Value>): ReadonlyMap<Key, Value> {
	return new ImmutableMap(source);
}
