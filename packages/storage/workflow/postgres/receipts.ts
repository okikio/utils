/** Validate a stored business result before lending it to a retry. @module */
import * as codec from '@okikio/schema/codec';
import { type Claim, ExecutionError } from '@okikio/workflow';
import { decode, encode, fingerprint } from '@okikio/workflow/execution';
import type { StoreScopeType } from './admission.ts';
import { one, type Tx } from './queries.ts';
import { cleanups } from './statements/mod.ts';
import type { ReceiptType, WriteOptions } from './store.ts';

/**
 * Read the saved result for this job and write key.
 * A matching key is not enough: the input and contract must also match.
 * When saving again, `expected` checks that the result did not change either.
 * Reject a conflict before returning a value through the application decoder.
 */
export async function readReceipt<Input, Value>(
	store: StoreScopeType,
	transaction: Tx,
	claim: Claim,
	options: WriteOptions<Input, Value>,
	expected?: ReturnType<typeof encode>,
): Promise<ReceiptType<Value> | undefined> {
	if (!options.key.trim() || options.key.length > 512) throw new ExecutionError('receipt_key');
	const digest = await fingerprint(options.input);
	const saved = await one(transaction, cleanups.receipt(store.namespace, claim.jobId, options.key));
	if (!saved) return;
	if (saved.fingerprint !== digest || saved.contract !== (options.contract ?? options.key)) {
		throw new ExecutionError('receipt_conflict');
	}
	const wire = decode(saved.value as ReturnType<typeof encode>);
	// Check the persisted representation and budget before applying its application decoder.
	encode(wire, 16_777_216);
	if (expected !== undefined && await fingerprint(wire) !== await fingerprint(decode(expected))) {
		throw new ExecutionError('receipt_conflict');
	}
	return Object.freeze({ value: await codec.read(options.result, wire) });
}
