import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { lookup } from './builtin.ts';

describe('hash built-in crypto lookup', () => {
	it('looks up node:crypto on the first call, not when the lookup is made', () => {
		const process = globalThis.process as { getBuiltinModule(id: string): unknown };
		const original = process.getBuiltinModule;
		const calls: string[] = [];
		process.getBuiltinModule = (id: string) => {
			calls.push(id);
			return original.call(process, id);
		};
		try {
			// The module makes its shared lookup the same way, so importing it does no lookup either.
			const find = lookup();
			expect(calls).toEqual([]);
			expect(typeof (find() as { createHash?: unknown } | undefined)?.createHash).toBe('function');
			expect(calls).toEqual(['node:crypto']);
			find();
			expect(calls).toEqual(['node:crypto']);
		} finally {
			process.getBuiltinModule = original;
		}
	});

	it('gives undefined when the host refuses built-in modules', () => {
		const process = globalThis.process as { getBuiltinModule(id: string): unknown };
		const original = process.getBuiltinModule;
		process.getBuiltinModule = () => {
			throw new Error('refused');
		};
		try {
			expect(lookup()()).toBeUndefined();
		} finally {
			process.getBuiltinModule = original;
		}
	});
});
