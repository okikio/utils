// @installed-consumer: Parse CSS through the installed package, including CSSTree's declaration types.
import { it } from 'node:test';
import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import * as css from '@okikio/format/css';

it('classifies stylesheet URLs through the installed entry', () => {
	const parsed = css.parse('@font-face { src: url(a.woff2) } .x { background: url(b.webp); --c: 1 }');
	const kinds: readonly css.ResourceKind[] = css.resources(parsed).map((reference) => reference.kind);
	deepStrictEqual(kinds, ['font', 'image']);
	deepStrictEqual(css.customProperties(parsed), ['--c']);
	strictEqual(typeof css.generateSource(parsed.ast), 'string');
});
