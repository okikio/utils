/**
 * Static WebAssembly checksums: every CRC in the RevEng catalogue, Adler-32 and Fletcher-16. They detect accidental corruption and do not authenticate data.
 *
 * For hosts that allow only statically analyzable imports and refuse to compile WebAssembly at runtime,
 * such as Cloudflare Workers. This entry point has no dynamic import, no `import.meta.url`, no fetch and no
 * embedded module. Import the `.wasm` file with your bundler and pass the compiled module to `ready()`;
 * Wrangler and the Cloudflare Vite plugin turn a default `.wasm` import into a `WebAssembly.Module`.
 *
 * ```ts ignore
 * import wasm from '@okikio/hash/wasm/checksum.wasm';
 * import { hash, ready } from '@okikio/hash/checksum/static';
 *
 * await ready(wasm);
 * hash('CRC-32/ISO-HDLC', 'hello');
 * ```
 *
 * Nothing falls back to another backend. Elsewhere, prefer the default `@okikio/hash/checksum` entry.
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
export type AlgorithmType = NameType<'checksum'>;

const family = runtime<'checksum', CompiledType>({ family: 'checksum', mode: 'wasm' }, { load: attach });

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
