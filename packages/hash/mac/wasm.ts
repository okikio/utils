/**
 * WebAssembly-only keyed hashes: SipHash-2-4, SipHash-1-3 and HighwayHash. A key is required.
 *
 * Nothing loads until you call `ready()`, and nothing falls back to another backend. Pass the module in
 * the form you already have, or call `ready()` with no argument to load the file beside this module:
 *
 * ```ts ignore
 * import * as module from './vendor/mac.wasm'; // a copy of wasm/raw/mac.wasm from this package
 * import { hash, ready } from '@okikio/hash/mac/wasm';
 *
 * await ready(module);
 * hash('siphash-2-4', 'hello');
 * ```
 *
 * @module
 */
import type { InputType } from '../backend/bytes.ts';
import { type HashOptionsType, runtime } from '../backend/family.ts';
import type { HasherType } from '../backend/hasher.ts';
import type { SourceType } from '../wasm/load.ts';
import type { NameType } from '../wasm/registry.ts';

export { CollisionError, NotReadyError, UnsupportedError } from '../backend/family.ts';
export type { HashOptionsType } from '../backend/family.ts';
export type { HasherType } from '../backend/hasher.ts';
export type { InputType } from '../backend/bytes.ts';
export type { SourceType } from '../wasm/load.ts';

/** Algorithm names of this family. */
export type AlgorithmType = NameType<'mac'>;

const family = runtime({
	family: 'mac',
	mode: 'wasm',
	raw: () => new URL('../wasm/raw/mac.wasm', import.meta.url),
});

/**
 * Load the module. Without `source`, read or fetch `mac.wasm` beside this module. With `source`, use it
 * as it is: the exports of a WASM ESM import, a `WebAssembly.Module`, an `Instance`, a `Response`, bytes
 * or a URL.
 */
export function ready(source?: SourceType): Promise<void> {
	return family.ready(source);
}

/** Hash complete input. Throws `NotReadyError` before `ready()` resolves. Text is UTF-8. */
export function hash(name: AlgorithmType, input: InputType, options?: HashOptionsType): Uint8Array {
	return family.hash(name, input, options);
}

/** Start an incremental state. Throws `NotReadyError` before `ready()` resolves. */
export function create(name: AlgorithmType, options?: HashOptionsType): HasherType {
	return family.create(name, options);
}
