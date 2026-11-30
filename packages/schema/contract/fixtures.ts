/**
 * Run the cases of a contract against a reader, including the derived newer-writer cases.
 *
 * @module
 */
import type { Reader } from '../validation.ts';
import { canonical } from './canonical.ts';
import { derive } from './derive.ts';
import type { AcceptType, ContractDocumentType, RejectType } from './types.ts';

/** The result of one case. */
export interface CaseResultType {
	/** Case name. */
	readonly name: string;
	/** `accept` or `reject`. */
	readonly expect: 'accept' | 'reject';
	/** True when the reader did what the case expects. */
	readonly passed: boolean;
	/** Why the case failed. */
	readonly reason?: string;
}

/** Every case of a document: the authored accepted cases, the derived cases and the rejected cases. */
export function cases(
	document: ContractDocumentType,
): Readonly<{ accept: readonly AcceptType[]; reject: readonly RejectType[] }> {
	return Object.freeze({
		accept: Object.freeze([...document.fixtures.accept, ...derive(document)]),
		reject: document.fixtures.reject,
	});
}

/**
 * Run every case of a document through a reader and return one result per case. It never throws for a failed case.
 *
 * @example
 * ```ts
 * import * as contract from '@okikio/schema/contract';
 * declare const Reading: contract.ContractType;
 * const failed = contract.run(Reading.document(), Reading.schema).filter((result) => !result.passed);
 * ```
 */
export function run(document: ContractDocumentType, reader: Reader<unknown>): readonly CaseResultType[] {
	const { accept, reject } = cases(document);
	const results: CaseResultType[] = [];
	for (const entry of accept) {
		try {
			const output = canonical(reader.parse(entry.input));
			const expected = canonical(entry.output ?? entry.input);
			results.push(
				output === expected
					? { name: entry.name, expect: 'accept', passed: true }
					: { name: entry.name, expect: 'accept', passed: false, reason: `returned ${output}, not ${expected}` },
			);
		} catch (error) {
			results.push({ name: entry.name, expect: 'accept', passed: false, reason: (error as Error).message });
		}
	}
	for (const entry of reject) {
		try {
			reader.parse(entry.input);
			results.push({ name: entry.name, expect: 'reject', passed: false, reason: 'the reader accepted it' });
		} catch {
			results.push({ name: entry.name, expect: 'reject', passed: true });
		}
	}
	return Object.freeze(results.map((result) => Object.freeze(result)));
}
