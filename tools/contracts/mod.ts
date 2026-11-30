/**
 * Export the portable contracts of this repository to `contracts/`, and check that the committed files are current.
 *
 * ```text
 * catalog (TypeScript contracts) ──render()──► index.json + <area>/<id>.json ──write()──► contracts/
 *                                                                          └──check()──► differences
 * ```
 *
 * The files are what the Rust generator (`crates/contract-gen`) reads. Digests use canonical JSON, so the file
 * formatting and the source commit never change a digest. `check()` renders with the commit already recorded in the
 * index, so a later commit with the same contracts has no difference.
 *
 * @module
 */
import { contracts as capability } from '@okikio/capability/effect/export';
import * as contract from '@okikio/schema/contract';
import type { ContractType } from '@okikio/schema/contract';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

/** Every contract this repository exports, in a stable order. */
export const catalog: readonly ContractType[] = Object.freeze([...capability]);

/** The program name and format version recorded in each index. */
export const generator: contract.GeneratorType = Object.freeze({ name: 'tools/contracts', version: '1' });

/** Repository name recorded in each index. */
export const repository = 'github.com/okikio/utils';

/** Write one JSON file the way `deno fmt` keeps it: tabs and a final newline. */
function text(value: unknown): string {
	return `${JSON.stringify(value, null, '\t')}\n`;
}

/** Render the bundle files of a set of contracts, keyed by path relative to the bundle folder. */
export async function render(
	contracts: readonly ContractType[],
	commit: string,
): Promise<ReadonlyMap<string, string>> {
	const { index, documents } = await contract.bundle(contracts, { source: { repository, commit }, generator });
	const files = new Map<string, string>([['index.json', text(index)]]);
	for (const [path, document] of documents) files.set(path, text(document));
	return files;
}

/** List every file under a folder, relative to it, in a stable order. */
export function list(folder: string): string[] {
	if (!existsSync(folder)) return [];
	const found: string[] = [];
	const visit = (path: string) => {
		for (const name of readdirSync(path).sort()) {
			const entry = join(path, name);
			if (statSync(entry).isDirectory()) visit(entry);
			else found.push(relative(folder, entry).replaceAll('\\', '/'));
		}
	};
	visit(folder);
	return found;
}

/** Replace the folder content with the rendered files. Files of removed contracts go away. */
export function write(folder: string, files: ReadonlyMap<string, string>): void {
	rmSync(folder, { recursive: true, force: true });
	for (const [path, content] of files) {
		mkdirSync(dirname(join(folder, path)), { recursive: true });
		writeFileSync(join(folder, path), content);
	}
}

/** Read the source commit recorded in a committed index, or undefined when there is none. */
export function recorded(folder: string): string | undefined {
	const path = join(folder, 'index.json');
	if (!existsSync(path)) return undefined;
	const commit = (JSON.parse(readFileSync(path, 'utf8')) as { source?: { commit?: unknown } }).source?.commit;
	return typeof commit === 'string' ? commit : undefined;
}

/**
 * Return the differences between the committed folder and a fresh export: changed, missing and extra files, and the
 * class of each contract change. An empty list means the folder is current.
 */
export async function check(folder: string, contracts: readonly ContractType[] = catalog): Promise<readonly string[]> {
	const files = await render(contracts, recorded(folder) ?? 'unknown');
	const problems: string[] = [];
	const present = new Set(list(folder));
	for (const [path, content] of files) {
		if (!present.has(path)) {
			problems.push(`${path} is missing.`);
			continue;
		}
		const committed = readFileSync(join(folder, path), 'utf8');
		if (committed === content) continue;
		problems.push(`${path} is not current.`);
		if (path === 'index.json') continue;
		try {
			const before = JSON.parse(committed) as contract.ContractDocumentType;
			const after = JSON.parse(content) as contract.ContractDocumentType;
			for (const change of contract.diff(before, after).changes) {
				problems.push(`  ${change.kind}: ${change.direction}${change.path} ${change.message}`);
			}
		} catch (error) {
			problems.push(`  cannot compare: ${(error as Error).message}`);
		}
	}
	for (const path of present) if (!files.has(path)) problems.push(`${path} is not exported by any contract.`);
	return problems;
}
