import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { comparePaths, matchPath } from '@okikio/server/http';

describe('route path helpers', () => {
	it('matches literals exactly and a parameter with any nonempty segment', () => {
		expect(matchPath('/', '/')).toBe(true);
		expect(matchPath('/companies/:id', '/companies/42')).toBe(true);
		for (
			const pathname of ['/companies', '/companies/', '/companies/42/', '/companies//42', '/groups/42', 'companies/42']
		) {
			expect(matchPath('/companies/:id', pathname)).toBe(false);
		}
	});
	it('orders templates by their first literal difference, then by length', () => {
		expect(comparePaths('/groups/42', '/groups/:id')).toBeGreaterThan(0);
		expect(comparePaths('/:root/current', '/groups/:id')).toBeLessThan(0);
		expect(comparePaths('/groups/:id/members', '/groups/:id')).toBeGreaterThan(0);
		expect(comparePaths('/groups/:id', '/groups/:name')).toBe(0);
		expect(comparePaths('/', '/')).toBe(0);
	});
});
