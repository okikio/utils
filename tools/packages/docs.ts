/**
 * Check the TSDoc of every public export with `deno doc --lint`.
 *
 * Each focused package is checked alone, with all of its export targets, so a type is public only when one of the
 * package's own entries exports it. A type from another workspace package must be re-exported from the consumer's
 * `/types` entry. The umbrella `@okikio/utils` only re-exports focused packages, so it is not checked again here.
 *
 * Findings in third-party code are not reported, and a reference to a type that a third-party standard owns
 * (Temporal, Standard Schema, postgres.js, Valibot) is not a finding. Those types are documented by their own packages.
 *
 * @example Check every package, or only some
 * ```sh
 * node tools/packages/docs.ts
 * node tools/packages/docs.ts sql hash
 * ```
 * @module
 */
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@std/jsonc';

/** One diagnostic from `deno doc --lint` in first-party source. */
export interface FindingType {
	/** Rule code, for example `missing-jsdoc` or `private-type-ref`. */
	readonly code: string;
	/** Repository-relative `path:line:column` of the public symbol. */
	readonly location: string;
	/** The first line of the message. */
	readonly message: string;
}

/** Types that a third-party standard owns. Their packages document them. */
const ThirdParty =
	/^(?:Temporal|StandardSchemaV1|StandardTypedV1|StandardJSONSchemaV1|Sql|GenericSchema|GenericSchemaAsync)(?:\.|$)/u;

/** Whether `file` exports a `unique symbol` constant named `name`. */
function exportsSymbol(file: string, name: string, depth = 0): boolean {
	try {
		const source = readFileSync(file, 'utf8');
		if (new RegExp(`^export (?:declare )?const ${name}: unique symbol\\b`, 'mu').test(source)) return true;
		// A type-only symbol: `declare const name: unique symbol` with `export type { name }`.
		if (
			new RegExp(`^declare const ${name}: unique symbol\\b`, 'mu').test(source) &&
			new RegExp(`^export type \\{[^}]*\\b${name}\\b[^}]*\\};`, 'mu').test(source)
		) return true;
		// Follow one relative import of the name, as `import { brand } from './statement.ts'`.
		for (const match of source.matchAll(/^import (?:type )?\{([^}]*)\} from '(\.[^']+)';/gmu)) {
			const names = match[1]!.split(',').map((part) => part.trim().replace(/^type /u, ''));
			if (names.includes(name) && depth < 2) return exportsSymbol(join(dirname(file), match[2]!), name, depth + 1);
		}
		return false;
	} catch {
		return false;
	}
}

/** Read `deno doc --lint` output and keep the findings that belong to this repository. */
export function findings(output: string, root: string): readonly FindingType[] {
	const found = new Map<string, FindingType>();
	// deno prints color codes when it thinks it writes to a terminal.
	// deno-lint-ignore no-control-regex
	const plain = output.replace(/\x1b\[[0-9;]*m/gu, '');
	for (const block of plain.split(/\n(?=error\[)/u)) {
		const match = /^error\[([a-z-]+)\]: ([^\n]*)\n\s+--> (\S+)/u.exec(block);
		if (!match) continue;
		const [, code, message, path] = match as unknown as [string, string, string, string];
		const location = relative(root, path);
		if (location.startsWith('..') || location.includes('node_modules/')) continue;
		const referenced = /references private type '([^']+)'/u.exec(message)?.[1];
		if (referenced !== undefined && ThirdParty.test(referenced)) continue;
		// deno doc does not resolve a computed key such as `readonly [brand]: true` to the unique symbol that the same
		// module exports, so it reports that exported symbol as private. Skip only that case.
		if (
			referenced !== undefined && exportsSymbol(path.replace(/^file:\/\//u, '').replace(/:\d+:\d+$/u, ''), referenced)
		) continue;
		const key = `${code} ${location} ${referenced ?? ''}`;
		if (!found.has(key)) found.set(key, { code, location, message });
	}
	return [...found.values()];
}

/** Return the export targets of one package, as paths relative to the repository root. */
function entries(root: string, name: string): readonly string[] {
	const manifest = parse(readFileSync(join(root, 'packages', name, 'deno.jsonc'), 'utf8')) as {
		readonly exports?: Readonly<Record<string, string>>;
	};
	return Object.values(manifest.exports ?? {})
		.filter((target) => target.endsWith('.ts'))
		.map((target) => join('packages', name, target));
}

/** Check the selected packages, or every focused package, and return the findings by package. */
export function check(root: string, selected: readonly string[] = []): ReadonlyMap<string, readonly FindingType[]> {
	const names = selected.length > 0 ? selected : readdirSync(join(root, 'packages'), { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && entry.name !== 'utils' && !entry.name.startsWith('.'))
		.map((entry) => entry.name)
		.filter((name) => {
			try {
				return entries(root, name).length > 0;
			} catch {
				return false;
			}
		})
		.sort();
	const result = new Map<string, readonly FindingType[]>();
	for (const name of names) {
		const run = spawnSync('deno', ['doc', '--lint', ...entries(root, name)], {
			cwd: root,
			encoding: 'utf8',
			maxBuffer: 256 * 1024 * 1024,
		});
		if (run.error) throw run.error;
		result.set(name, findings(`${run.stdout}\n${run.stderr}`, root));
	}
	return result;
}

if (import.meta.main) {
	const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
	const result = check(root, process.argv.slice(2));
	let total = 0;
	for (const [name, list] of result) {
		total += list.length;
		for (const finding of list) console.error(`${finding.location}: ${finding.code}: ${finding.message}`);
		if (list.length > 0) console.error(`${name}: ${list.length} findings`);
	}
	if (total > 0) {
		console.error(`deno doc --lint: ${total} findings in first-party public API.`);
		process.exitCode = 1;
	} else console.log(`deno doc --lint: ${result.size} packages clean.`);
}
