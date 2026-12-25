import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Generated modules are ignored; a fresh checkout must prepare an explicit source checkpoint.
if (!existsSync(new URL('../../.tmp/artifacts/bench/freeze/inventory.json', import.meta.url))) {
	throw new Error('No prepared freeze checkpoint. Run mise run bench:freeze:prepare.');
}

const frozenResult: typeof import('@okikio/result') = await import(
	new URL('../../.tmp/artifacts/bench/freeze/generated/result-frozen.mjs', import.meta.url).href
);
const plainResult: typeof import('@okikio/result') = await import(
	new URL('../../.tmp/artifacts/bench/freeze/generated/result-plain.mjs', import.meta.url).href
);
const frozenRecord: typeof import('@okikio/collection/record') = await import(
	new URL('../../.tmp/artifacts/bench/freeze/generated/record-frozen.mjs', import.meta.url).href
);
const plainRecord: typeof import('@okikio/collection/record') = await import(
	new URL('../../.tmp/artifacts/bench/freeze/generated/record-plain.mjs', import.meta.url).href
);
const frozenCatalog: typeof import('@okikio/collection/catalog') = await import(
	new URL('../../.tmp/artifacts/bench/freeze/generated/catalog-frozen.mjs', import.meta.url).href
);
const plainCatalog: typeof import('@okikio/collection/catalog') = await import(
	new URL('../../.tmp/artifacts/bench/freeze/generated/catalog-plain.mjs', import.meta.url).href
);
const frozenProgress: Pick<typeof import('@okikio/task'), 'ProgressSchema'> = await import(
	new URL('../../.tmp/artifacts/bench/freeze/generated/progress-frozen.mjs', import.meta.url).href
);
const plainProgress: Pick<typeof import('@okikio/task'), 'ProgressSchema'> = await import(
	new URL('../../.tmp/artifacts/bench/freeze/generated/progress-plain.mjs', import.meta.url).href
);

/** Check the prepared runtime dependency closure before and after measurement. */
const inventoryBytes = readFileSync(new URL('../../.tmp/artifacts/bench/freeze/inventory.json', import.meta.url));
const inventory = JSON.parse(inventoryBytes.toString('utf8')) as {
	readonly schemaVersion: number;
	readonly provenance: { readonly inputs: Readonly<Record<string, string>> };
};
if (inventory.schemaVersion !== 2) {
	throw new Error('Run mise run bench:freeze:prepare for this source checkpoint first.');
}
/** Source identifiers and hashes recorded with each benchmark result. */
const provenance = {
	inventorySha256: createHash('sha256').update(inventoryBytes).digest('hex'),
	inputs: inventory.provenance.inputs,
};
/** Reject a changed inventory or source checkpoint before its timings can be attributed to the saved inputs. */
function verifyInputs(): void {
	if (
		createHash('sha256').update(
			readFileSync(new URL('../../.tmp/artifacts/bench/freeze/inventory.json', import.meta.url)),
		)
			.digest('hex') !==
			provenance.inventorySha256
	) {
		throw new Error('Freeze inventory changed during measurement. Discard this run.');
	}
	for (const [path, expected] of Object.entries(provenance.inputs)) {
		const bytes = readFileSync(new URL(`../../${path}`, import.meta.url));
		if (createHash('sha256').update(bytes).digest('hex') !== expected) {
			throw new Error(`Freeze benchmark input changed: ${path}. Prepare a new checkpoint.`);
		}
	}
}
verifyInputs();

/** Treatment labels are stored on every sample, rather than inferred from order. */
type Variant = 'frozen' | 'plain';
/** One preconfigured synchronous workload; its returned checksum is consumed. */
interface Workload {
	/** Stable descriptive name used in raw output and summary tables. */
	readonly name: string;
	/** Concrete work counted as one operation. */
	readonly operation: string;
	/** True for an inspected source function; false for a deliberately scoped model. */
	readonly actualSource: boolean;
	/** The returned function owns its retained values, outside the source baseline. */
	readonly build: (variant: Variant) => (iterations: number) => number;
}
/** One elapsed sample is a batch average, not a service-request tail latency. */
interface Sample {
	readonly workload: string;
	readonly variant: Variant;
	readonly pair: number;
	readonly order: number;
	readonly iterations: number;
	readonly milliseconds: number;
	readonly nanosecondsPerOperation: number;
	readonly operationsPerSecond: number;
	readonly checksum: number;
}
/** Produced values remain observable through these module-level slots. */
const retained: unknown[][] = [];
/** A power-of-two ring bounds retained memory while making factory results escape. */
const ringSize = 1024;
/** Test fields are identical for both variants and use ordinary own data properties. */
const recordValue = { id: 'asset-1', visits: 19, active: true, group: 'crawl' };
/** Definition objects are shared inputs; the catalog wrappers alone are under test. */
const definitions = Object.fromEntries(
	Array.from(
		{ length: 16 },
		(_, index) => [`asset${index}`, { id: `asset.${index}`, kind: 'asset' }],
	),
);

/** Keep each workload's allocations reachable after the timer ends. */
function ring(): unknown[] {
	const values = new Array<unknown>(ringSize);
	retained.push(values);
	return values;
}
/** Fail early if a successful output differs; this is independent of immutability. */
function equal(actual: unknown, expected: unknown, label: string): void {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) {
		throw new Error(`${label}: successful values differ.`);
	}
}
/** Confirm that unsupported input still rejects in both A/B modules. */
function rejects(action: () => unknown, label: string): void {
	let failed = false;
	try {
		action();
	} catch {
		failed = true;
	}
	if (!failed) throw new Error(`${label}: invalid input was accepted.`);
}
/** Compare both treatments and record the weakened mutation contract. `bench:freeze:verify` calls this, never a run. */
function validate(): Record<string, unknown> {
	equal(frozenResult.ok(9), plainResult.ok(9), 'Result');
	equal(
		frozenRecord.entries(recordValue),
		plainRecord.entries(recordValue),
		'Record entries',
	);
	equal(
		frozenRecord.snapshot(recordValue),
		plainRecord.snapshot(recordValue),
		'Record snapshot',
	);
	equal(
		frozenProgress.ProgressSchema.parse({ completed: 2, total: 3 }),
		plainProgress.ProgressSchema.parse({ completed: 2, total: 3 }),
		'Progress',
	);
	rejects(() =>
		frozenRecord.snapshot({
			get unsafe() {
				throw new Error('getter called');
			},
		}), 'frozen record');
	rejects(() =>
		plainRecord.snapshot({
			get unsafe() {
				throw new Error('getter called');
			},
		}), 'plain record');
	rejects(
		() => frozenProgress.ProgressSchema.parse({ completed: 4, total: 3 }),
		'frozen progress',
	);
	rejects(
		() => plainProgress.ProgressSchema.parse({ completed: 4, total: 3 }),
		'plain progress',
	);
	const frozen = frozenResult.ok({ count: 1 }),
		plain = plainResult.ok({ count: 1 });
	const frozenCatalogValue = frozenCatalog.create('bench', definitions),
		plainCatalogValue = plainCatalog.create('bench', definitions);
	equal(
		Object.keys(frozenCatalogValue),
		Object.keys(plainCatalogValue),
		'Catalog keys',
	);
	equal(
		frozenCatalog.ids(frozenCatalogValue),
		plainCatalog.ids(plainCatalogValue),
		'Catalog identifiers',
	);
	if (
		frozenCatalog.get(frozenCatalogValue, 'asset.0') !== definitions.asset0 ||
		plainCatalog.get(plainCatalogValue, 'asset.0') !== definitions.asset0
	) throw new Error('Catalog lost exact definition identity.');
	const target = { id: 'new', kind: 'asset' };
	const frozenRecords = frozenRecord.entries(recordValue),
		plainRecords = plainRecord.entries(recordValue);
	const frozenProgressValue = frozenProgress.ProgressSchema.parse({
			completed: 2,
			total: 3,
		}),
		plainProgressValue = plainProgress.ProgressSchema.parse({
			completed: 2,
			total: 3,
		});
	const checks = {
		successfulOutputsEqual: true,
		invalidInputsRejected: true,
		frozenResultTagWritable: Reflect.set(frozen, 'ok', false),
		plainResultTagWritable: Reflect.set(plain, 'ok', false),
		frozenNestedPayloadStillMutable: Reflect.set(frozen.value, 'count', 2),
		frozenCatalogExtensible: Object.isExtensible(frozenCatalogValue),
		plainCatalogExtensible: Object.isExtensible(plainCatalogValue),
		plainCatalogAddedEntryAcceptedByObject: Reflect.set(
			plainCatalogValue,
			'added',
			target,
		),
		plainCatalogAddedEntryKnownToMetadata: plainCatalog.get(plainCatalogValue, 'new') !== undefined,
		frozenRecordEntriesExtensible: Object.isExtensible(frozenRecords),
		plainRecordEntriesExtensible: Object.isExtensible(plainRecords),
		frozenProgressCompletedWritable: Reflect.set(
			frozenProgressValue,
			'completed',
			4,
		),
		plainProgressCompletedWritable: Reflect.set(
			plainProgressValue,
			'completed',
			4,
		),
	};
	if (
		checks.frozenResultTagWritable || !checks.plainResultTagWritable ||
		checks.frozenCatalogExtensible || !checks.plainCatalogExtensible ||
		checks.plainCatalogAddedEntryKnownToMetadata
	) {
		throw new Error(
			'Mutation-contract experiment did not produce the expected distinction.',
		);
	}
	return checks;
}

/** Workloads retain source validation and serialization around the selected freeze calls. */
const workloads: readonly Workload[] = [
	{
		name: 'result-create',
		operation: 'one actual result.ok wrapper with a numeric value',
		actualSource: true,
		build(variant) {
			const factory = variant === 'frozen' ? frozenResult.ok : plainResult.ok,
				values = ring();
			return (count) => {
				for (let i = 0; i < count; i++) values[i & (ringSize - 1)] = factory(i);
				let sum = 0;
				for (const v of values) if (v) sum += (v as { value: number }).value;
				return sum;
			};
		},
	},
	{
		name: 'result-read',
		operation: 'one read of an already-created Result value',
		actualSource: true,
		build(variant) {
			const factory = variant === 'frozen' ? frozenResult.ok : plainResult.ok;
			const values = Array.from({ length: 4096 }, (_, i) => factory(i));
			retained.push(values);
			return (count) => {
				let sum = 0;
				for (let i = 0; i < count; i++) {
					const value = values[i & 4095]!;
					sum += value.ok ? value.value : 0;
				}
				return sum;
			};
		},
	},
	{
		name: 'effect-envelope',
		operation:
			'modeled already-validated effect occurrence allocation plus WeakSet registration; excludes schema parsing and async delivery',
		actualSource: false,
		build(variant) {
			const values = ring(),
				occurrences = new WeakSet<object>(),
				definition = { kind: 'effect', id: 'asset.saved' };
			const factory = variant === 'frozen'
				? (value: number) => {
					const occurrence = {
						kind: 'effect-occurrence',
						definition,
						key: 'asset:1',
						value,
					};
					occurrences.add(occurrence);
					return Object.freeze(occurrence);
				}
				: (value: number) => {
					const occurrence = {
						kind: 'effect-occurrence',
						definition,
						key: 'asset:1',
						value,
					};
					occurrences.add(occurrence);
					return occurrence;
				};
			return (count) => {
				for (let i = 0; i < count; i++) values[i & (ringSize - 1)] = factory(i);
				let sum = 0;
				for (const v of values) if (v) sum += (v as { value: number }).value;
				return sum;
			};
		},
	},
	{
		name: 'record-entries',
		operation: 'one actual record.entries call for four fields',
		actualSource: true,
		build(variant) {
			const factory = variant === 'frozen' ? frozenRecord.entries : plainRecord.entries,
				values = ring();
			return (count) => {
				for (let i = 0; i < count; i++) {
					values[i & (ringSize - 1)] = factory(
						recordValue,
					);
				}
				let sum = 0;
				for (const v of values) if (v) sum += (v as unknown[]).length;
				return sum;
			};
		},
	},
	{
		name: 'record-snapshot',
		operation: 'one actual record.snapshot call for four fields',
		actualSource: true,
		build(variant) {
			const factory = variant === 'frozen' ? frozenRecord.snapshot : plainRecord.snapshot,
				values = ring();
			return (count) => {
				for (let i = 0; i < count; i++) {
					values[i & (ringSize - 1)] = factory(
						recordValue,
					);
				}
				let sum = 0;
				for (const v of values) if (v) sum += (v as { visits: number }).visits;
				return sum;
			};
		},
	},
	{
		name: 'progress-validate',
		operation: 'one actual ProgressSchema parse including JSON checking/copying',
		actualSource: true,
		build(variant) {
			const factory = variant === 'frozen' ? frozenProgress.ProgressSchema.parse : plainProgress.ProgressSchema.parse,
				values = ring();
			const input = {
				completed: 0,
				total: 1024,
				unit: 'pages',
				message: 'crawling',
				data: { queued: 3 },
			};
			return (count) => {
				for (let i = 0; i < count; i++) {
					input.completed = i & 1023;
					values[i & (ringSize - 1)] = factory(input);
				}
				let sum = 0;
				for (const v of values) {
					if (v) {
						sum += (v as { completed: number }).completed;
					}
				}
				return sum;
			};
		},
	},
	{
		name: 'catalog-create',
		operation: 'one actual catalog.create for 16 shared definitions',
		actualSource: true,
		build(variant) {
			const factory = variant === 'frozen' ? frozenCatalog.create : plainCatalog.create,
				values = ring();
			return (count) => {
				for (let i = 0; i < count; i++) {
					values[i & (ringSize - 1)] = factory(
						'bench.assets',
						definitions,
					);
				}
				let sum = 0;
				for (const v of values) if (v) sum += Object.keys(v).length;
				return sum;
			};
		},
	},
	{
		name: 'progress-result-json',
		operation: 'validate progress, wrap it in Result, serialize/parse the result',
		actualSource: false,
		build(variant) {
			const parse = variant === 'frozen' ? frozenProgress.ProgressSchema.parse : plainProgress.ProgressSchema.parse;
			const ok = variant === 'frozen' ? frozenResult.ok : plainResult.ok,
				values = ring();
			const input = {
				completed: 0,
				total: 1024,
				unit: 'pages',
				message: 'crawling',
				data: { queued: 3 },
			};
			return (count) => {
				for (let i = 0; i < count; i++) {
					input.completed = i & 1023;
					values[i & (ringSize - 1)] = JSON.parse(
						JSON.stringify(ok(parse(input))),
					);
				}
				let sum = 0;
				for (const v of values) {
					if (v) {
						sum += (v as { value: { completed: number } }).value.completed;
					}
				}
				return sum;
			};
		},
	},
];
export { provenance, retained, type Sample, validate, type Variant, verifyInputs, workloads };
