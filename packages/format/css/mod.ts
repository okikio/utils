/**
 * Parse CSS with CSSTree and read what a stylesheet references and uses.
 *
 * `parse()` keeps recoverable syntax errors as `problems` instead of discarding the
 * stylesheet, because real CSS often contains vendor syntax or one invalid declaration.
 * `resources()` lists external URLs and classifies them as font, image, import or other
 * from the property or at-rule that holds them. `customProperties()`, `mediaFeatures()`
 * and `pseudoClasses()` list declared names in source order without duplicates.
 *
 * Nothing here fetches a referenced URL.
 *
 * @module
 */
// @ts-types="@types/css-tree"
import {
	type Atrule,
	type CssLocation,
	type CssNode,
	generate,
	parse as parseCss,
	type SyntaxParseError,
	walk,
	type WalkContext,
} from 'css-tree';

export type { CssLocation, CssNode };

/** CSS source context accepted by CSSTree. */
export type ParseContext =
	| 'stylesheet'
	| 'atrule'
	| 'atrulePrelude'
	| 'mediaQueryList'
	| 'mediaQuery'
	| 'condition'
	| 'rule'
	| 'selectorList'
	| 'selector'
	| 'block'
	| 'declarationList'
	| 'declaration'
	| 'value';

/** One recoverable CSS parser problem. */
export interface ParseProblem {
	/** Parser explanation for this recoverable error. */
	readonly message: string;
	/** Zero-based offset in the original CSS. */
	readonly offset: number;
	/** One-based source line. */
	readonly line: number;
	/** One-based column within that line. */
	readonly column: number;
}

/** Parsed CSS AST plus non-fatal parser problems. */
export interface ParsedStylesheet {
	/** Root node in the requested parse context. */
	readonly ast: CssNode;
	/** Recoverable diagnostics in parser order. */
	readonly problems: readonly ParseProblem[];
}

/** Kind of external resource referenced by a CSS construct. */
export type ResourceKind = 'font' | 'image' | 'import' | 'other';

/** One external URL referenced by CSS and the syntax context that owns it. */
export interface ResourceReference {
	/** URL text before resolution against a base URL. */
	readonly url: string;
	/** Resource category inferred from its surroundings. */
	readonly kind: ResourceKind;
	/** Containing declaration name, when present. */
	readonly property?: string;
	/** Enclosing at-rule name, when present. */
	readonly atRule?: string;
	/** Source range when position tracking is enabled. */
	readonly location?: CssLocation;
}

/**
 * Parse CSS into a detailed CSSTree AST.
 *
 * Parse errors are retained as data because browser CSS frequently contains a
 * recoverable invalid declaration or vendor syntax that should not discard the
 * rest of the stylesheet.
 *
 * @example
 * ```ts
 * import * as css from '@okikio/format/css';
 *
 * const parsed = css.parse('@font-face { src: url(font.woff2) } .hero { background: url(hero.webp) }');
 * console.log(css.resources(parsed));
 * ```
 */
export function parse(
	source: string,
	options: { readonly context?: ParseContext; readonly filename?: string } = {},
): ParsedStylesheet {
	const problems: ParseProblem[] = [];
	const customContext = options.context && options.context !== 'stylesheet';
	const ast = parseCss(source, {
		...(customContext ? { context: options.context } : {}),
		...(options.filename ? { filename: options.filename } : {}),
		positions: true,
		parseCustomProperty: true,
		onParseError(error) {
			problems.push(parseProblem(error));
		},
	});
	return { ast, problems };
}

/** Return distinct resource references in source order, with the first location for each URL and context. */
export function resources(parsed: ParsedStylesheet): readonly ResourceReference[] {
	const references: ResourceReference[] = [];
	const keys = new Set<string>();
	walk(parsed.ast, function (this: WalkContext, node: CssNode) {
		if (node.type === 'AtrulePrelude' && this.atrule?.name.toLowerCase() === 'import') {
			// Only the first token is the stylesheet target. Skip the conditions that follow it.
			const target = node.children.first;
			if (target?.type === 'String' || target?.type === 'Url') {
				addReference(references, keys, {
					url: target.value,
					kind: 'import',
					atRule: this.atrule.name,
					...(target.loc ? { location: target.loc } : {}),
				});
			}
			return this.skip;
		}
		if (node.type !== 'Url') return;
		addReference(references, keys, {
			url: node.value,
			kind: classifyUrl(this.declaration?.property, this.atrule),
			...(this.declaration ? { property: this.declaration.property } : {}),
			...(this.atrule ? { atRule: this.atrule.name } : {}),
			...(node.loc ? { location: node.loc } : {}),
		});
	});
	return references;
}

/** Parse CSS and immediately return its external resource references. */
export function parseResources(
	source: string,
	options: { readonly context?: ParseContext; readonly filename?: string } = {},
): readonly ResourceReference[] {
	return resources(parse(source, options));
}

/** Return declared CSS custom property names in source order without duplicates. */
export function customProperties(parsed: ParsedStylesheet): readonly string[] {
	const names: string[] = [];
	const seen = new Set<string>();
	walk(parsed.ast, {
		visit: 'Declaration',
		enter(node) {
			if (!node.property.startsWith('--') || seen.has(node.property)) return;
			seen.add(node.property);
			names.push(node.property);
		},
	});
	return names;
}

/** Return media feature names used by the stylesheet, such as `prefers-reduced-motion`. */
export function mediaFeatures(parsed: ParsedStylesheet): readonly string[] {
	const names: string[] = [];
	const seen = new Set<string>();
	walk(parsed.ast, {
		visit: 'Feature',
		enter(node) {
			const name = node.name.toLowerCase();
			if (seen.has(name)) return;
			seen.add(name);
			names.push(name);
		},
	});
	return names;
}

/** Return pseudo-class names used by selectors, such as `focus-visible`. */
export function pseudoClasses(parsed: ParsedStylesheet): readonly string[] {
	const names: string[] = [];
	const seen = new Set<string>();
	walk(parsed.ast, {
		visit: 'PseudoClassSelector',
		enter(node) {
			const name = node.name.toLowerCase();
			if (seen.has(name)) return;
			seen.add(name);
			names.push(name);
		},
	});
	return names;
}

/** Generate normalized CSS for a parsed node when a caller needs an inspectable representation. */
export function generateSource(node: CssNode): string {
	return generate(node);
}

function classifyUrl(propertyName: string | undefined, atRule: Atrule | null): ResourceKind {
	const atRuleName = atRule?.name.toLowerCase();
	if (atRuleName === 'import') return 'import';
	if (atRuleName === 'font-face') return 'font';

	const property = propertyName?.toLowerCase();
	if (!property) return 'other';
	if (IMAGE_PROPERTIES.has(property)) return 'image';
	return 'other';
}

function addReference(references: ResourceReference[], keys: Set<string>, reference: ResourceReference): void {
	const key = `${reference.kind}\u0000${reference.property ?? ''}\u0000${reference.atRule ?? ''}\u0000${reference.url}`;
	if (keys.has(key)) return;
	keys.add(key);
	references.push(reference);
}

function parseProblem(error: SyntaxParseError): ParseProblem {
	return { message: error.message, offset: error.offset, line: error.line, column: error.column };
}

const IMAGE_PROPERTIES = new Set([
	'background',
	'background-image',
	'border-image',
	'border-image-source',
	'content',
	'cursor',
	'list-style',
	'list-style-image',
	'mask',
	'mask-border-source',
	'mask-image',
]);
