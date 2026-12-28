import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { checkNamespaces } from './namespaces.ts';

const modules = new Map([['@okikio/capability', new Set(['resource'])]]);
const guide = (body: string) => ['# Example', '```ts runnable=example.ts', body, '```'].join('\n');

describe('skill example namespaces', () => {
	it('reports the location and owning module for a nested namespace', () => {
		const example = guide("import * as cap from '@okikio/utils/capability';\ncap.resource.define(options);");
		expect(() => checkNamespaces('notes.md', example, modules)).toThrow('notes.md:4');
		expect(() => checkNamespaces('notes.md', example, modules)).toThrow('resource.define');
		const jsr = example.replace('@okikio/utils/', 'jsr:@okikio/');
		expect(() => checkNamespaces('notes.md', jsr, modules)).toThrow('resource.define');
	});

	it('follows named namespace aliases and versioned package imports', () => {
		const nested = new Map([['@okikio/collection', new Set(['record'])], [
			'@okikio/collection/record',
			new Set(['json']),
		]]);
		const body = guide("import {record as rec} from 'jsr:@okikio/collection@^1';\nrec.json.copy(value);");
		expect(() => checkNamespaces('nested.md', body, nested)).toThrow('json.copy');
		const existing = guide("import {json} from '@okikio/collection/record';\njson.copy(value);");
		checkNamespaces('direct.md', existing, nested);
	});
	it('checks code fences inside TSDoc without interpreting prose as code', () => {
		const comment = [
			'/**',
			' * cap.resource.define in text',
			' * ```ts',
			" * import * as cap from '@okikio/capability';",
			' * cap.resource.define(input);',
			' * ```',
			' */',
		].join('\n');
		expect(() => checkNamespaces('example.ts', comment, modules)).toThrow('example.ts:5');
	});
	it('allows ordinary properties, direct imports and local names that shadow imports', () => {
		const example = guide([
			"import * as cap from '@okikio/capability';",
			"import { resource } from '@okikio/capability';",
			'resource.define(options);',
			'cap.scope(ctx, options);',
			'cap.data.name;',
			'function local(cap) { return cap.resource.name; }',
			'// cap.resource.define(options);',
		].join('\n'));
		checkNamespaces('notes.md', example, modules);
	});
});
