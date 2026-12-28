/**
 * Bundles: the committed, portable form of a set of contracts.
 *
 * A bundle is one index and one file per contract:
 *
 * ```text
 * contracts/
 *   index.json                          format, source, generator, entries, digest
 *   <area>/<id>.json                    one contract document
 * ```
 *
 * Each entry records the SHA-256 digest of the canonical JSON of its document. The bundle digest is the SHA-256 of the
 * canonical JSON of `{ format, entries }`, so a reader can check that no file changed after the export. The source
 * commit is not part of any digest: an export from a later commit with the same contracts has the same digests.
 *
 * @module
 */
import { canonical } from './canonical.ts';
import { ContractError } from './define.ts';
import type { ContractDocumentType, ContractType } from './types.ts';

/** Format name of a bundle index. */
export const FORMAT = 'okikio.contract.bundle.v1';

/** One contract in a bundle index. */
export interface EntryType {
	/** Contract id. */
	readonly id: string;
	/** Major version. */
	readonly version: number;
	/** Folder of the file. */
	readonly area: string;
	/** Path of the file, relative to the bundle folder. */
	readonly path: string;
	/** `sha256:` and the lower-case hex SHA-256 of the canonical JSON of the document. */
	readonly digest: string;
}

/** Where a bundle came from. */
export interface SourceType {
	/** Repository, for example `github.com/owner/repo`. */
	readonly repository: string;
	/** Commit of the export. Not part of any digest. */
	readonly commit: string;
}

/** The program that wrote a bundle. */
export interface GeneratorType {
	/** Program name. */
	readonly name: string;
	/** Program version. */
	readonly version: string;
}

/** The index of a bundle. */
export interface IndexType {
	/** Always {@link FORMAT}. */
	readonly format: typeof FORMAT;
	/** Where the bundle came from. */
	readonly source: SourceType;
	/** The program that wrote it. */
	readonly generator: GeneratorType;
	/** Contracts, sorted by id. */
	readonly entries: readonly EntryType[];
	/** `sha256:` and the hex SHA-256 of the canonical JSON of `{ format, entries }`. */
	readonly digest: string;
}

/** A bundle in memory: the index and the documents by path. */
export interface BundleType {
	/** The index. */
	readonly index: IndexType;
	/** Documents by path relative to the bundle folder. */
	readonly documents: ReadonlyMap<string, ContractDocumentType>;
}

/** Options of {@link bundle}. */
export interface BundleOptionsType {
	/** Where the bundle came from. */
	readonly source: SourceType;
	/** The program that wrote it. */
	readonly generator: GeneratorType;
}

/** Return `sha256:` and the hex SHA-256 of a text, encoded as UTF-8. */
export async function digest(text: string): Promise<string> {
	const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
	return `sha256:${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Return the digest of the canonical JSON of a document. */
export function documentDigest(document: ContractDocumentType): Promise<string> {
	return digest(canonical(document));
}

/**
 * Export contracts as a bundle. Each contract's `document()` applies its profile and runs its cases, so a bundle never
 * holds a contract that its TypeScript reader disagrees with.
 *
 * @example
 * ```ts
 * import * as contract from '@okikio/schema/contract';
 * declare const contracts: readonly contract.ContractType[];
 * const { index } = await contract.bundle(contracts, {
 *   source: { repository: 'github.com/owner/repo', commit: '0000000' },
 *   generator: { name: 'contracts', version: '1.0.0' },
 * });
 * ```
 *
 * @throws {ContractError} When an id appears twice, or a contract fails its profile or its cases.
 */
export async function bundle(contracts: readonly ContractType[], options: BundleOptionsType): Promise<BundleType> {
	const documents = new Map<string, ContractDocumentType>();
	const entries: EntryType[] = [];
	const ids = new Set<string>();
	for (
		const contract of [...contracts].sort((a, b) => {
			if (a.id < b.id) return -1;
			return a.id > b.id ? 1 : 0;
		})
	) {
		if (ids.has(contract.id)) throw new ContractError(contract.id, 'a bundle holds one version of each id.');
		ids.add(contract.id);
		const document = contract.document();
		const path = `${document.area}/${document.id}.json`;
		documents.set(path, document);
		entries.push(Object.freeze({
			id: document.id,
			version: document.version,
			area: document.area,
			path,
			digest: await documentDigest(document),
		}));
	}
	const frozen = Object.freeze(entries);
	const index: IndexType = Object.freeze({
		format: FORMAT,
		source: Object.freeze({ ...options.source }),
		generator: Object.freeze({ ...options.generator }),
		entries: frozen,
		digest: await digest(canonical({ format: FORMAT, entries: frozen })),
	});
	return Object.freeze({ index, documents });
}

/**
 * Check a bundle read back from files: every document must match its entry digest, and the index must match its own
 * digest. Returns the problems found; an empty list means the bundle is intact.
 */
export async function verify(index: IndexType, documents: ReadonlyMap<string, unknown>): Promise<readonly string[]> {
	const problems: string[] = [];
	if (index.format !== FORMAT) problems.push(`index format is ${JSON.stringify(index.format)}, not ${FORMAT}.`);
	if (await digest(canonical({ format: index.format, entries: index.entries })) !== index.digest) {
		problems.push('index digest does not match its entries.');
	}
	for (const entry of index.entries) {
		const document = documents.get(entry.path);
		if (document === undefined) problems.push(`${entry.path} is missing.`);
		else if (await digest(canonical(document)) !== entry.digest) {
			problems.push(`${entry.path} does not match its digest.`);
		}
	}
	for (const path of documents.keys()) {
		if (!index.entries.some((entry) => entry.path === path)) problems.push(`${path} is not in the index.`);
	}
	return Object.freeze(problems);
}
