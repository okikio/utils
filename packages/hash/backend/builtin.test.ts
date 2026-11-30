import { describe, it } from 'node:test';
import { expect } from '@std/expect';

describe('hash built-in crypto lookup', () => {
	it('looks up node:crypto on the first call, not at import', async () => {
		const process = globalThis.process as { getBuiltinModule(id: string): unknown };
		const original = process.getBuiltinModule;
		const calls: string[] = [];
		process.getBuiltinModule = (id: string) => {
			calls.push(id);
			return original.call(process, id);
		};
		try {
			// The query string gives a module instance that no other file imports, so an earlier import cannot hide the lookup.
			const lookup = await import('./builtin.ts?import-time') as typeof import('./builtin.ts');
			expect(calls).toEqual([]);
			expect(typeof (lookup.builtinCrypto() as { createHash?: unknown } | undefined)?.createHash).toBe('function');
			expect(calls).toEqual(['node:crypto']);
			lookup.builtinCrypto();
			expect(calls).toEqual(['node:crypto']);
		} finally {
			process.getBuiltinModule = original;
		}
	});
});
