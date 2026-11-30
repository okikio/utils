/**
 * Legacy digests: MD2, MD4, MD5, SHA-1, RIPEMD-128/160/256/320, Tiger and Tiger2. Pass `key` for HMAC-MD5,
 * HMAC-SHA1 or HMAC-RIPEMD160.
 *
 * These are broken or weak for collision resistance. Use them only to read existing data or speak an
 * existing protocol. Where SHA-1 is unavoidable, prefer `sha1-checked`: it detects the known collision
 * attacks and throws instead of returning a digest an attacker chose.
 *
 * ```ts
 * import { hash } from '@okikio/hash/legacy';
 *
 * hash('sha1-checked', 'hello');
 * ```
 *
 * @module
 */
import type { InputType } from '../backend/bytes.ts';
import { type HashOptionsType, runtime } from '../backend/family.ts';
import { fallbacks } from '../backend/fallback/legacy.ts';
import type { HasherType } from '../backend/hasher.ts';
import type { SourceType } from '../wasm/load.ts';
import { text } from '../wasm/packed/legacy.ts';
import type { NameType } from '../wasm/registry.ts';

export { CollisionError, NotReadyError, UnsupportedError } from '../backend/family.ts';
export type { HashOptionsType } from '../backend/family.ts';
export type { HasherType } from '../backend/hasher.ts';
export type { InputType } from '../backend/bytes.ts';
export type { SourceType } from '../wasm/load.ts';

/** Algorithm names of this family. */
export type AlgorithmType = NameType<'legacy'>;

const family = runtime({
	family: 'legacy',
	mode: 'auto',
	packed: text,
	raw: () => new URL('../wasm/raw/legacy.wasm', import.meta.url),
	fallbacks,
});

/**
 * Load the WebAssembly module now instead of on first use. Synchronous calls before it resolves run on
 * `node:crypto` or pure JavaScript where they can. Pass `source` to use a module you loaded
 * yourself.
 */
export function ready(source?: SourceType): Promise<void> {
	return family.ready(source);
}

/** Hash complete input. Text is UTF-8. */
export function hash(name: AlgorithmType, input: InputType, options?: HashOptionsType): Uint8Array {
	return family.hash(name, input, options);
}

/**
 * The backend the next `hash` call for `name` would use (`native`, `wasm`, `portable`, or `none` when it
 * would throw). `length` is the input size in bytes; omit it for `create`. For diagnostics and tests.
 */
export function backend(
	name: AlgorithmType,
	length?: number,
	options?: HashOptionsType,
): 'native' | 'wasm' | 'portable' | 'none' {
	return family.backend(name, length, options);
}

/** Start an incremental state; finalize it with `digest()` or release it with `destroy()`. */
export function create(name: AlgorithmType, options?: HashOptionsType): HasherType {
	return family.create(name, options);
}
