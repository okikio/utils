/**
 * SHA-3 family on the host's `node:crypto` (OpenSSL in Node.js and Deno, BoringSSL in Bun), and nothing else.
 *
 * Calls throw `UnsupportedError` where the host has no `node:crypto`, such as a browser, or where it lacks an
 * algorithm or an option (HMAC, output length). Incremental HMAC states cannot be cloned. `ready()` resolves at once.
 *
 * ```ts
 * import { hash } from '@okikio/hash/sha3/native';
 *
 * hash('sha3-256', 'hello');
 * ```
 *
 * @module
 */
import type { InputType } from '../backend/bytes.ts';
import { type HashOptionsType, runtime } from '../backend/family.ts';
import type { HasherType } from '../backend/hasher.ts';
import type { SourceType } from '../wasm/load.ts';
import { fallbacks } from '../backend/fallback/sha3.ts';
export { CollisionError, NotReadyError, UnsupportedError } from '../backend/family.ts';
export type { HashOptionsType } from '../backend/family.ts';
export type { HasherType } from '../backend/hasher.ts';
export type { InputType } from '../backend/bytes.ts';
export type { SourceType } from '../wasm/load.ts';

/** Algorithm names this entry point runs. */
export type AlgorithmType = 'sha3-224' | 'sha3-256' | 'sha3-384' | 'sha3-512' | 'shake128' | 'shake256';

const family = runtime({
	family: 'sha3',
	mode: 'native',
	fallbacks,
});

/** Resolves at once; `node:crypto` needs no loading. Present so that every entry point has the same shape. */
export function ready(source?: SourceType): Promise<void> {
	return family.ready(source);
}

/** Hash complete input with this backend only. Text is UTF-8. */
export function hash(name: AlgorithmType, input: InputType, options?: HashOptionsType): Uint8Array {
	return family.hash(name, input, options);
}

/** Start an incremental state with this backend only. */
export function create(name: AlgorithmType, options?: HashOptionsType): HasherType {
	return family.create(name, options);
}
