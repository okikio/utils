/** Resolve persisted definitions without rewriting observations under current application code. @module */
import * as contract from '@okikio/schema/contract';
import * as record from '@okikio/collection/record';
import { ArchiveSchema, RecordSchema } from './schema.ts';
import type { AttributeType, EntryType, RecordType } from './schema.ts';
import { freeze, limits, own } from './data.ts';
import type { LimitsType } from './data.ts';
import type { AttributeIssue } from '../../../attribute/types.ts';

/** Check the digest of every included definition, even when no observation currently references it. */
async function verify(entry: EntryType): Promise<void> {
	if (await contract.digest(contract.canonical(entry.descriptor)) !== entry.digest) {
		throw new TypeError('Saved meter definition digest does not match its descriptor.');
	}
}
/** Match a row to its already-frozen definition without walking the shared descriptor again. */
function matching(saved: RecordType): RecordType {
	if (saved.id !== `meter:${saved.definition.descriptor.id}`) {
		throw new TypeError('Saved meter occurrence does not match its definition.');
	}
	const { definition, ...row } = saved;
	return Object.freeze({ ...freeze(row), definition });
}
/**
 * Read an expanded record or compact archive using only its saved bytes.
 * Structural checks and definition digests establish intact links. They do not authenticate a producer or rerun
 * semantic validation. Original diagnostics remain historical facts; no current meter definition is consulted.
 * The caller supplies parsed JSON so duplicate JSON object keys must be rejected by its text parser if required.
 */
export async function read(input: unknown, options: LimitsType = {}): Promise<readonly RecordType[]> {
	const policy = limits(options);
	// Own the complete input before hashing yields; a caller cannot swap a definition during verification.
	const owned = own(input, policy);
	record.assert(owned, 'saved meter data');
	if (owned.format === 'okikio.meter.record/2') {
		const saved = RecordSchema.parse(owned);
		await verify(saved.definition);
		freeze(saved.definition);
		return Object.freeze([matching(saved)]);
	}
	const archive = ArchiveSchema.parse(owned);
	if (archive.records.length > policy.maximumRecords) throw new RangeError('Meter archive exceeds maximumRecords.');
	if (archive.definitions.length > policy.maximumDefinitions) {
		throw new RangeError('Meter archive exceeds maximumDefinitions.');
	}
	const identities = new Set<string>();
	for (const entry of archive.definitions) {
		if (identities.has(entry.digest)) throw new TypeError('Meter archive repeats a definition digest.');
		identities.add(entry.digest);
		await verify(entry);
		freeze(entry);
	}
	return Object.freeze(archive.records.map((row) => {
		const definition = archive.definitions[row.definition ?? 0];
		if (definition === undefined) throw new TypeError('Meter archive references a missing definition.');
		return matching({ ...row, format: 'okikio.meter.record/2' as const, definition });
	}));
}

/** A display projection attaches the saved expectation without enlarging every stored issue. */
export interface ExplainedIssueType extends AttributeIssue {
	/** The declaration at recording time. Unknown attributes have no declared expectation. */
	readonly expected?: AttributeType;
	/** The processing policy that produced the diagnostic, retained in the same saved definition. */
	readonly processing: RecordType['definition']['descriptor']['processing'];
}
/** Explain retained diagnostics from their own definition; this never reclassifies old observations. */
export function issues(saved: RecordType): readonly ExplainedIssueType[] {
	return Object.freeze((saved.value.attributeIssues ?? []).map((issue) => {
		const expected = saved.definition.descriptor.attributes[issue.path[1]];
		return freeze({
			...issue,
			...(expected === undefined ? {} : { expected }),
			processing: saved.definition.descriptor.processing,
		});
	}));
}
