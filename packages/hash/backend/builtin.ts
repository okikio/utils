/**
 * Find the host's `node:crypto` module without importing it.
 *
 * Deno, Node and Bun expose their built-in modules through `process.getBuiltinModule()`. A browser has no `process`.
 * This module is apart from `native.ts`, so a static entry can use the lookup and still not load the native hash path.
 * Importing this module does no lookup.
 *
 * @module
 */

/**
 * Make a lookup of the host's `node:crypto` module. Making it does no lookup. The first call looks the module up, and
 * later calls give the same result. A browser, or a host that refuses built-in modules, gives `undefined`.
 *
 * @example
 * ```ts
 * const find = lookup();
 * const crypto = find(); // the lookup happens here, once
 * ```
 */
export function lookup(): () => unknown {
	let found: { readonly value: unknown } | undefined;
	return () => {
		if (found) return found.value;
		let value: unknown;
		try {
			value = (globalThis as { process?: { getBuiltinModule?(id: string): unknown } }).process?.getBuiltinModule?.(
				'node:crypto',
			);
		} catch {
			// A host that refuses built-in modules, such as a permission-limited runtime, uses the portable path.
			value = undefined;
		}
		found = { value };
		return value;
	};
}

/** The host's `node:crypto` module, looked up on the first call and then kept. Importing this module runs no lookup. */
export const builtinCrypto: () => unknown = lookup();
