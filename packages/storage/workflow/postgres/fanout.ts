/** Admit a bounded group of subscribers in the producer's PostgreSQL transaction. @module */
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import { client, ExecutionError } from '@okikio/workflow';
import type { Claim, DefinitionType, InputType, ReferenceType } from '@okikio/workflow';
import { decode, encode, fingerprint, identity, ReferenceSchema } from '@okikio/workflow/execution';
import { readRun, type StoreScopeType } from './admission.ts';
import type { Tx } from './queries.ts';
import type { Store } from './store.ts';

/** A producer job supplies the same event key, membership version and plain input data on every retry. */
export interface FanoutType<D extends readonly DefinitionType[]> {
	/** Identify one event within this producer job. Use at most 128 characters. */
	readonly key: string;
	/** Identify the routing rules that chose this set of subscribers. */
	readonly version: string;
	/** Choose one to sixteen named subscribers. Each definition checks its own input before admission. */
	readonly targets: {
		readonly [K in keyof D]: {
			/** Stable subscriber name. Two subscribers may run the same definition. */
			readonly name: string;
			/** Exact version of an activity or workflow allowed by the producer's successor policy. */
			readonly definition: D[K];
			/** JSON data for this subscriber. The whole group shares the producer's input budget. */
			readonly input: NoInfer<InputType<D[K]>>;
		};
	};
}

/** One accepted subscriber. Use its reference to inspect completion or failure separately. */
export interface DeliveryType {
	/** Stable name from the producer's routing rules. */
	readonly name: string;
	/** Saved run in the producer's namespace and scope. */
	readonly ref: ReferenceType;
}

const SubscriberLimit = 16;
const NameSchema = schema.string({ minLength: 1, maxLength: 128, pattern: /\S/ });
// A reference contains only validated strings and an identity. The wire and application shapes agree.
const Deliveries = codec.identity(schema.array(schema.object({ name: NameSchema, ref: ReferenceSchema }), {
	minLength: 1,
	maxLength: SubscriberLimit,
}));

/**
 * Commit the manifest fingerprint with the admitted jobs. Sorting makes receipt identity independent of
 * discovery order. A replacement worker must reuse the original plan even if subscriptions have changed.
 */
export async function fanout(
	store: Store<Tx>,
	scope: StoreScopeType,
	claim: Claim | undefined,
	options: FanoutType<readonly DefinitionType[]>,
): Promise<readonly DeliveryType[]> {
	if (!claim) throw new ExecutionError('claim_binding');
	const key = NameSchema.parse(options.key);
	const version = NameSchema.parse(options.version);
	if (options.targets.length < 1 || options.targets.length > SubscriberLimit) {
		throw new ExecutionError('fanout_targets');
	}
	// Snapshot plain inputs before the first await. Code and codecs stay in memory, outside the receipt identity.
	const targets = options.targets.map(({ name, definition, input }) => ({
		name: NameSchema.parse(name),
		definition,
		input: encode(input, 16_777_216),
	})).sort((a, b) => {
		if (a.name < b.name) return -1;
		return a.name > b.name ? 1 : 0;
	});
	if (new Set(targets.map(({ name }) => name)).size !== targets.length) throw new ExecutionError('fanout_targets');
	const members = targets.map(({ name, definition, input }) => ({ name, definition: identity(definition), input }));
	const write = { key: 'fanout:' + key, contract: 'fanout-v1', input: { version, members }, result: Deliveries };
	const saved = await store.transaction(claim, write, async (transaction, receipt) => {
		const prior = await receipt.get();
		if (prior) return prior;
		// The guarded transaction has locked this run. Each submission sees previous charges in the same transaction.
		const parent = await readRun(scope, transaction, claim.runId);
		const admission = client({ store, policy: parent.policy }).in(transaction, { claim });
		const deliveries: DeliveryType[] = [];
		for (const { name, definition, input } of targets) {
			const ref = await admission.trigger(definition, decode(input), {
				scope: parent.scope,
				key: await fingerprint(['fanout-v1', claim.jobId, key, name]),
			});
			deliveries.push({ name, ref });
		}
		return await receipt.save(deliveries);
	});
	return saved.value;
}
