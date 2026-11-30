import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import { engineProblems, NODE_ENGINE } from './check.ts';

describe('package engine check', () => {
	it('accepts the one Node.js floor', () => {
		expect(engineProblems({ engines: { node: NODE_ENGINE } })).toEqual([]);
	});

	it('refuses a missing, older or wider Node.js range', () => {
		for (const engines of [undefined, { node: '>=22.18.0' }, { node: '>=24' }, { node: '*' }, { deno: '>=2' }]) {
			expect(engineProblems({ engines })).toEqual([`engines.node must be "${NODE_ENGINE}".`]);
		}
	});

	it('refuses a manifest that is not an object', () => {
		expect(engineProblems(undefined)).toEqual(['The package manifest must be an object.']);
	});
});
