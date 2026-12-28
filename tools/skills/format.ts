/** Format TypeScript examples and declaration excerpts with the repository's pinned Deno. @module */
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { checkNamespaces } from './namespaces.ts';
import { execFileSync } from 'node:child_process';

/** Format fenced snippets together so a full catalog only starts one formatter.
 * Keep the original fence labels (including runnable filenames) and all prose.
 */
export function formatCode(markdown: string): string {
	const pattern = /^```(ts|typescript|js|javascript|json|jsonc)\b[^\n]*\n([\s\S]*?)^```/gmu;
	const blocks = Array.from(markdown.matchAll(pattern));
	if (!blocks.length) return markdown;
	const input = blocks.map(([, lang, body]) => '```' + lang + '\n' + body + '```\n').join('\n');
	const result = execFileSync('deno', [
		'fmt',
		'--no-config',
		'--no-editorconfig',
		'--ext',
		'md',
		'--indent-width',
		'2',
		'--line-width',
		'80',
		'--single-quote',
		'-',
	], { input, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
	const formatted = Array.from(result.matchAll(pattern));
	if (formatted.length !== blocks.length) throw new Error('Deno changed the number of documentation examples');
	let i = 0;
	return markdown.replace(
		pattern,
		(block: string) => block.slice(0, block.indexOf('\n') + 1) + formatted[i++]![2] + '```',
	);
}

/** Format Markdown examples as a batch, keeping files and code fences in their original order. */
export function formatPages(pages: string[]): string[] {
	const separator = '\n<!-- End of skill page -->\n';
	const documents = formatCode(pages.join(separator)).split(separator);
	if (documents.length !== pages.length) throw new Error('Unexpected page boundary in generated examples');
	return documents;
}

/** Keep the runnable tags, output and surrounding prose in authored guides intact. */
export function formatGuides(check: boolean, namespaces: ReadonlyMap<string, ReadonlySet<string>>): void {
	const paths = globSync(['README.md', 'docs/**/*.md', 'packages/**/*.md'], {
		exclude: ['**/node_modules/**', '**/dist/**', '**/history/**', '**/fixtures/**'],
	});
	const authored = new Map<string, string>();
	for (const path of paths) {
		const source = readFileSync(path, 'utf8');
		if (!source.startsWith('<!-- Generated') && source.includes('```')) authored.set(path, source);
	}
	const formatted = formatPages([...authored.values()]);
	let index = 0;
	for (const [path, source] of authored) {
		if (check) checkNamespaces(path, source, namespaces);
		const next = formatted[index++]!;
		if (source === next) continue;
		if (check) throw new Error('Run mise run fmt:docs to format examples in ' + path);
		writeFileSync(path, next);
	}
}
