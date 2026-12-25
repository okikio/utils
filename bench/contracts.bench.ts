/**
 * Service admission and authoritative announcements, with provider I/O excluded.
 * No event is kept between iterations.
 */
import { bench, do_not_optimize, group } from 'mitata';
import * as schema from '@okikio/schema';
import * as resilience from '@okikio/capability/resilience';
import * as context from '@okikio/context';
import * as effect from '@okikio/capability/effect';
import * as entitlement from '@okikio/authz/entitlement';
import * as meter from '@okikio/capability/effect/meter';
import * as permission from '@okikio/authz/permission';
import * as requirement from '@okikio/capability/requirement';
import { run } from '#tools/bench/run.ts';

const TargetSchema = schema.object({ id: schema.string() });
const Read = permission.define({ id: 'bench.asset.read', target: TargetSchema });
const Export = entitlement.define({ id: 'bench.export.csv' });
const NeedsExport = entitlement.require(Export);
const Saved = effect.define({
	id: 'bench.asset.saved',
	description: 'A stored asset was accepted.',
	value: TargetSchema,
});
const Bytes = meter.define({ id: 'bench.download.bytes', unit: 'byte', aggregation: 'sum' });
const clock = new context.TestClock();
await using owner = context.create({ id: 'contracts-benchmark', clock });
const permissions = permission.scope(owner, {
	permissions: [Read],
	checker: {
		maximumChecks: 100,
		async check(_ctx, requests) {
			return requests.map((entry) => ({ allowed: permission.matches(entry, Read) && entry.target.id === 'public' }));
		},
	},
});
const requirements = requirement.scope(owner, {
	interpreters: {
		entitlement: {
			async apply() {},
		},
	},
});
const effects = effect.scope(owner, {
	effects: [Saved, meter.effect(Bytes)],
	emitter: {
		async emit() {},
	},
});

const policy = [
	resilience.timeout('PT2S'),
	resilience.retry({ maximumAttempts: 3, jitter: false }),
	resilience.idempotent({ maximumKeyBytes: 128 }),
];

/** A request validates policy, admits the feature, announces its result and records usage. */
async function request(): Promise<string> {
	do_not_optimize(await permission.check(permissions, Read, { id: 'public' }));
	await requirement.check(requirements, [NeedsExport]);
	const saved = await effect.emit(effects, Saved, { id: 'asset-1' }, { key: 'save:asset-1' });
	const receipt = await effect.decode(await effect.encode(saved), [Saved]);
	await meter.record(effects, Bytes, 2048, { key: 'download:asset-1' });
	do_not_optimize(resilience.validate(policy, { safety: 'unsafe' }));
	return receipt.value.id;
}
group('authorized asset request: feature admission, accepted effect and usage reading', () => {
	bench(
		'complete local admission and durable-envelope round trip, no provider I/O',
		async () => do_not_optimize(await request()),
	);
});
await run();
