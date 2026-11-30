/** Every rule of a scope path, and escaping of stored values that predate the rules. @module */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { escapeScope, formatScope, isScope, parseScope, ScopeError, within } from './scope.ts';

describe('scope paths', () => {
	it('splits on / and keeps segments opaque', () => {
		expect(parseScope('acme/sales/emea')).toEqual(['acme', 'sales', 'emea']);
		expect(parseScope('org:acme/team:x')).toEqual(['org:acme', 'team:x']);
		expect(formatScope(['a', 'b'])).toBe('a/b');
		expect(Object.isFrozen(parseScope('a'))).toBe(true);
	});

	it('rejects each broken rule with its reason', () => {
		const reason = (scope: string) => {
			try {
				parseScope(scope);
			} catch (error) {
				expect(error).toBeInstanceOf(ScopeError);
				return (error as ScopeError).reason;
			}
			return 'accepted';
		};
		expect(reason('')).toBe('empty');
		expect(reason('a//b')).toBe('empty');
		expect(reason('a/')).toBe('empty');
		expect(reason('a/b/c/d/e/f/g/h')).toBe('accepted');
		expect(reason('a/b/c/d/e/f/g/h/i')).toBe('depth');
		expect(reason('x'.repeat(64))).toBe('accepted');
		expect(reason('x'.repeat(65))).toBe('segment-length');
		expect(reason(Array.from({ length: 5 }, () => 'y'.repeat(60)).join('/'))).toBe('length');
		expect(reason('a/./b')).toBe('dot');
		expect(reason('..')).toBe('dot');
		expect(reason('a\nb')).toBe('control');
		expect(reason('a\u0085')).toBe('control');
		expect(reason(' a')).toBe('space');
		expect(reason('a/b ')).toBe('space');
		expect(isScope('a b')).toBe(true);
	});

	it('reads old values that break a rule as one escaped segment', () => {
		expect(escapeScope('tenant-1')).toEqual(['tenant-1']);
		expect(escapeScope('a/b')).toEqual(['a', 'b']);
		expect(escapeScope('a//b')).toEqual(['a%2F%2Fb']);
		expect(escapeScope(' a%')).toEqual(['%20a%25']);
		expect(escapeScope('a\tb')).toEqual(['a%09b']);
		expect(() => escapeScope('..')).toThrow(ScopeError);
	});

	it('tests prefixes', () => {
		expect(within(['a', 'b'], ['a'])).toBe(true);
		expect(within(['a', 'b'], ['a', 'b'])).toBe(true);
		expect(within(['a'], ['a', 'b'])).toBe(false);
		expect(within(['ab'], ['a'])).toBe(false);
	});
});
