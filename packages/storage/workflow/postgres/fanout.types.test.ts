/** Compile against the public entry point. Each destination keeps its own input contract. */
import type { Claim } from '@okikio/workflow';
import type { WorkflowReference } from '@okikio/workflow/types';
import type { Reader } from '@okikio/schema';
import type { DeliveryType, Store } from '@okikio/storage/workflow/postgres';

/** A text subscriber and a numeric subscriber can share one event without sharing input types. */
function subscriptions(
	store: Store,
	claim: Claim,
	index: Omit<WorkflowReference, 'input'> & { input: Reader<string, string> },
	audit: Omit<WorkflowReference, 'input'> & { input: Reader<number, number> },
): Promise<readonly DeliveryType[]> {
	const event = { key: 'page-1', version: '1' };
	void store.fanout(claim, {
		...event,
		targets: [
			{ name: 'index', definition: index, input: 'page-1' },
			// @ts-expect-error Only the index accepts text.
			{ name: 'audit', definition: audit, input: 'page-1' },
		],
	});
	return store.fanout(claim, {
		...event,
		targets: [
			{ name: 'index', definition: index, input: 'page-1' },
			{ name: 'audit', definition: audit, input: 1 },
		],
	});
}
void subscriptions;
