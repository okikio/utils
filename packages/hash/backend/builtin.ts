/**
 * Find the host's `node:crypto` module without importing it.
 *
 * Deno, Node and Bun expose their built-in modules through `process.getBuiltinModule()`. A browser has no `process`.
 * This module is apart from `native.ts`, so a static entry can use the lookup and still not load the native hash path.
 * Importing this module does no lookup.
 *
 * @module
 */

let builtin: { readonly value: unknown } | undefined;

/**
 * The host's `node:crypto` module, looked up on the first call and then kept. Importing this module runs no lookup.
 * A browser, or a host that refuses built-in modules, gives `undefined`.
 */
export function builtinCrypto(): unknown {
	if (builtin) return builtin.value;
	let value: unknown;
	try {
		value = (globalThis as { process?: { getBuiltinModule?(id: string): unknown } }).process?.getBuiltinModule?.(
			'node:crypto',
		);
	} catch {
		// A host that refuses built-in modules, such as a permission-limited runtime, uses the portable path.
		value = undefined;
	}
	builtin = { value };
	return value;
}
