/**
 * Compare the contract bundle of a change with the bundle of its base branch, and block a breaking change that keeps
 * the same major version.
 *
 * ```text
 * base contracts/ ──┐
 *                   ├── gate() ──► failures: breaking change without a new major version, removed contract,
 * this contracts/ ──┘                         lower version
 *                                  notices:  additive and deprecating changes, new contracts, new major versions
 * ```
 *
 * The comparison uses `diff()` from `@okikio/schema/contract`, so it applies the same classes as the rest of the
 * contract tools. A breaking change is allowed only when the version of that contract goes up. A removed contract
 * always fails: a reader in another language may still depend on it, so a removal needs a deliberate base change.
 *
 * @module
 */
import { cwd as hostCwd } from 'node:process';
import * as contract from '@okikio/schema/contract';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { list } from './mod.ts';

/** Files of one bundle folder, keyed by path relative to the folder. */
export type FilesType = ReadonlyMap<string, string>;

/** Result of {@link gate}. */
export interface GateType {
	/** Changes that block the merge. Empty when the change is safe for existing readers and writers. */
	readonly failures: readonly string[];
	/** Changes that are safe but that a reviewer should see. */
	readonly notices: readonly string[];
}

/** One index entry, as far as the gate reads it. */
interface EntryType {
	readonly id: string;
	readonly version: number;
	readonly path: string;
}

/** Read the entries of a bundle index, keyed by contract id. An absent index gives no entries. */
function entries(files: FilesType): Map<string, EntryType> {
	const text = files.get('index.json');
	const found = new Map<string, EntryType>();
	if (text === undefined) return found;
	const index = JSON.parse(text) as { entries?: readonly EntryType[] };
	for (const entry of index.entries ?? []) found.set(entry.id, entry);
	return found;
}

/** Parse one contract document of a bundle. */
function document(files: FilesType, entry: EntryType, side: string): contract.ContractDocumentType {
	const text = files.get(entry.path);
	if (text === undefined) throw new TypeError(`The ${side} index lists ${entry.path}, but the file is missing.`);
	return JSON.parse(text) as contract.ContractDocumentType;
}

/**
 * Classify every contract change from `base` to `head`.
 *
 * @example
 * ```ts
 * import { files, gate } from './gate.ts';
 * const result = gate(files.git('origin/main'), files.folder('contracts'));
 * if (result.failures.length > 0) process.exit(1);
 * ```
 */
export function gate(base: FilesType, head: FilesType): GateType {
	const failures: string[] = [];
	const notices: string[] = [];
	const before = entries(base);
	const after = entries(head);
	for (const [id, old] of before) {
		const next = after.get(id);
		if (next === undefined) {
			failures.push(`${id}: the contract was removed.`);
			continue;
		}
		if (next.version < old.version) {
			failures.push(`${id}: the version went down from ${old.version} to ${next.version}.`);
			continue;
		}
		const result = contract.diff(document(base, old, 'base'), document(head, next, 'head'));
		const bumped = next.version > old.version;
		for (const change of result.changes) {
			const line = `${id}: ${change.kind}: ${change.direction}${change.path} ${change.message}`;
			if (change.kind === 'breaking' && !bumped) failures.push(`${line} (needs version ${old.version + 1})`);
			else notices.push(line);
		}
		if (bumped) notices.push(`${id}: new major version ${next.version} (was ${old.version}).`);
	}
	for (const [id, entry] of after) {
		if (!before.has(id)) notices.push(`${id}: new contract at version ${entry.version}.`);
	}
	return Object.freeze({ failures: Object.freeze(failures), notices: Object.freeze(notices) });
}

/** Ways to read the files of one bundle. */
export const files = Object.freeze({
	/** Read a bundle folder on disk. A missing folder gives no files. */
	folder(path: string): FilesType {
		return new Map(list(path).map((name) => [name, readFileSync(join(path, name), 'utf8')]));
	},

	/**
	 * Read `contracts/` at a git revision of the repository that contains `cwd`. A revision without the folder gives no
	 * files, so the first change that adds contracts has only notices.
	 */
	git(revision: string, cwd = hostCwd(), folder = 'contracts'): FilesType {
		const names = execFileSync('git', ['ls-tree', '-r', '--name-only', revision, '--', folder], {
			cwd,
			encoding: 'utf8',
		}).split('\n').filter((name) => name !== '');
		return new Map(names.map((name) => [
			name.slice(folder.length + 1),
			execFileSync('git', ['show', `${revision}:${name}`], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }),
		]));
	},
});
