/**
 * Save meter observations with the definitions needed to interpret them later.
 *
 * Create one explicit writer for the meters accepted by your recipient. A single saved record includes its full
 * definition. A compact batch stores each distinct definition once and uses small integer references inside the
 * same object. Index zero is implicit, so a single-meter batch needs no per-row definition field. Persist that whole object using your existing store; this module opens no store or global registry.
 * @module
 */
import * as contract from '@okikio/schema/contract';
import * as effects from '../../mod.ts';
import { effect } from '../mod.ts';
import type { EffectDefinition, EffectOccurrence } from '../../types.ts';
import type { MeterDefinition } from '../types.ts';
import { describe } from './definition.ts';
import { charge, freeze, limits, own } from './data.ts';
import type { LimitsType } from './data.ts';
import { EnvelopeSchema } from './schema.ts';
import type { ArchiveType, EntryType, RecordType } from './schema.ts';

/** An explicit serializer owns immutable descriptors, while the application owns persistence and deduplication. */
export interface Writer {
	/** Encode one observation with its complete definition. Rejects unregistered or changed definitions. */
	record(occurrence: EffectOccurrence): Promise<RecordType>;
	/** Encode a bounded batch with one definition per content digest; repeated occurrence keys remain in order. */
	batch(occurrences: Iterable<EffectOccurrence>): Promise<ArchiveType>;
}
/** A prepared definition binds exact in-process identity to the portable snapshot captured before any record. */
interface Registered {
	readonly meter: MeterDefinition;
	readonly entry: EntryType;
	/** Exact canonical descriptor text detects changed foreign projections before a writer returns saved data. */
	readonly canonical: string;
}

/**
 * Snapshot portable definitions once for an explicit persistence owner.
 * Hashing occurs at creation, not for every observation. Opaque validators and conversions reject because a JSON
 * shape alone cannot explain their behavior. Multiple revisions with the same meter name are allowed; their exact
 * effect objects select the correct snapshot. Projection drift rejects instead of attaching stale meaning.
 */
export async function create(definitions: Iterable<MeterDefinition>, options: LimitsType = {}): Promise<Writer> {
	const policy = limits(options);
	const prepared: { meter: MeterDefinition; descriptor: EntryType['descriptor']; canonical: string }[] = [];
	const effectsSeen = new Set<EffectDefinition>();
	const budget = { bytes: 2, nodes: 1 };
	let scanned = 0;
	// Capture every definition before the first await, preserving one coherent creation-time snapshot.
	for (const meter of definitions) {
		if (++scanned > policy.maximumDefinitions) throw new RangeError('Meter archive exceeds maximumDefinitions.');
		effect(meter);
		if (effectsSeen.has(meter.effect)) continue;
		effectsSeen.add(meter.effect);
		const descriptor = own(describe(meter), policy);
		// The digest has fixed ASCII length; charge its eventual wrapper before retaining the descriptor.
		charge({ digest: 'sha256:' + '0'.repeat(64), descriptor }, policy, budget, prepared.length > 0);
		prepared.push({ meter, descriptor, canonical: contract.canonical(descriptor) });
	}
	const registered = new Map<EffectDefinition, Registered>();
	for (const input of prepared) {
		const entry = freeze({ digest: await contract.digest(input.canonical), descriptor: input.descriptor });
		registered.set(input.meter.effect, { meter: input.meter, canonical: input.canonical, entry });
	}
	/** Encode an owned envelope without expanding or copying its registered descriptor. */
	const encode = async (occurrence: EffectOccurrence) => {
		const selected = registered.get(occurrence.definition);
		if (selected === undefined) throw new TypeError('Meter archive requires the exact registered effect definition.');
		const envelope = freeze(EnvelopeSchema.parse(own(await effects.encode(occurrence), policy)));
		return { envelope, selected };
	};
	/** Foreign converters must keep their declared behavior stable throughout an encoding operation. */
	const unchanged = (selected: Registered): void => {
		if (contract.canonical(describe(selected.meter)) !== selected.canonical) {
			throw new TypeError('Meter definition changed after archive writer creation.');
		}
	};
	/** A single record includes its full immutable descriptor and is independently interpretable. */
	const record = async (occurrence: EffectOccurrence): Promise<RecordType> => {
		const { envelope, selected } = await encode(occurrence);
		unchanged(selected);
		return own({ ...envelope, format: 'okikio.meter.record/2' as const, definition: selected.entry }, policy);
	};
	/** Charge rows and definitions before retention, and check each used projection once before returning the batch. */
	const batch = async (occurrences: Iterable<EffectOccurrence>): Promise<ArchiveType> => {
		const entries: EntryType[] = [];
		const positions = new Map<string, number>();
		const used = new Set<Registered>();
		const records: ArchiveType['records'][number][] = [];
		const budget = { bytes: 0, nodes: 0 };
		charge({ format: 'okikio.meter.archive/2', definitions: [], records: [] }, policy, budget);
		for (const occurrence of occurrences) {
			if (records.length >= policy.maximumRecords) throw new RangeError('Meter archive exceeds maximumRecords.');
			const { envelope, selected } = await encode(occurrence);
			used.add(selected);
			let index = positions.get(selected.entry.digest);
			if (index === undefined) {
				index = entries.length;
				charge(selected.entry, policy, budget, index > 0);
				positions.set(selected.entry.digest, index);
				entries.push(selected.entry);
			}
			const row = { ...envelope, ...(index === 0 ? {} : { definition: index }) };
			charge(row, policy, budget, records.length > 0);
			records.push(row);
		}
		for (const selected of used) unchanged(selected);
		return own({ format: 'okikio.meter.archive/2', definitions: entries, records } as ArchiveType, policy);
	};
	return Object.freeze({ record, batch });
}

export { issues, read } from './read.ts';
export type { ExplainedIssueType } from './read.ts';
export type {
	ArchiveRow,
	ArchiveType,
	AttributeType,
	DefinitionType,
	DirectionsType,
	EntryType,
	EnvelopeType,
	ReadingType,
	RecordType,
} from './schema.ts';
export type { AttributeIssue } from '../../../attribute/types.ts';
export type { LimitsType } from './data.ts';
