/**
 * Static WebAssembly legacy digests: MD2, MD4, MD5, SHA-1, SHA-1 with collision detection, RIPEMD and Tiger. They are broken or weak for collision resistance; use them only to read old data or speak old protocols.
 *
 * For hosts that allow only statically analyzable imports and refuse to compile WebAssembly at runtime,
 * such as Cloudflare Workers. This entry point has no dynamic import, no `import.meta.url`, no fetch and no
 * embedded module. Import the `.wasm` file with your bundler and pass the compiled module to `ready()`;
 * Wrangler and the Cloudflare Vite plugin turn a default `.wasm` import into a `WebAssembly.Module`.
 *
 * ```ts ignore
 * import wasm from '@okikio/hash/wasm/legacy.wasm';
 * import { hash, ready } from '@okikio/hash/legacy/static';
 *
 * await ready(wasm);
 * hash('sha1-checked', 'hello');
 * ```
 *
 * Nothing falls back to another backend. Elsewhere, prefer the default `@okikio/hash/legacy` entry.
 *
 * @module
 */
import type { InputType } from '../backend/bytes.ts';
import type { HasherType } from '../backend/hasher.ts';
import { type HashOptionsType, runtime } from '../backend/runtime.ts';
import { attach, type CompiledType } from '../wasm/attach.ts';
import type { NameType } from '../wasm/registry.ts';

export { CollisionError, NotReadyError, UnsupportedError } from '../backend/runtime.ts';
export type { HashOptionsType } from '../backend/runtime.ts';
export type { HasherType } from '../backend/hasher.ts';
export type { InputType } from '../backend/bytes.ts';
export type { CompiledType } from '../wasm/attach.ts';

/** Algorithm names of this family. */
export type AlgorithmType = NameType<'legacy'>;

const family = runtime<'legacy', CompiledType>({ family: 'legacy', mode: 'wasm' }, { load: attach });

/**
 * Attach the compiled module: a `WebAssembly.Module`, an `Instance`, the exports of a WASM ESM import, or a
 * namespace whose `default` is one of these. Bytes and URLs are refused.
 */
export function ready(source: CompiledType): Promise<void> {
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
