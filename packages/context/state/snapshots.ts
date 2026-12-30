import * as codec from '@okikio/schema/codec';
import type { Contract, ContractOutput } from '@okikio/schema/codec';
import * as json from '@okikio/collection/record/json';
import { CommitError, ConflictError, ContractSchema, SnapshotSchema } from './store.ts';
import type { SnapshotType, Store } from './store.ts';
import { type Configuration, type DecodedSnapshot, type OpenOptions } from './persistent.ts';

/** Validate every local option before a lazy initial factory or storage mutation can run. */
function configure<Definition extends Contract>(options: OpenOptions<Definition>): Configuration<Definition> {
	codec.input(options.value);
	codec.output(options.value);
	ContractSchema.parse(options.contract);
	if (!['atomic', 'single-writer'].includes(options.store.concurrency)) {
		throw new TypeError('State store coordination is missing.');
	}
	const migrations = (options.migrations ?? []).map((entry) => {
		ContractSchema.parse(entry.contract);
		if (entry.contract === options.contract || typeof entry.read !== 'function') {
			throw new TypeError('State migration requires an old contract and reader.');
		}
		// Snapshot the original method and preserve a class migration's private receiver.
		const read = entry.read;
		return Object.freeze({ contract: entry.contract, read: (value: unknown) => read.call(entry, value) });
	});
	if (new Set(migrations.map((entry) => entry.contract)).size !== migrations.length) {
		throw new TypeError('State migration contracts must be unique.');
	}
	const maximumPending = count(options.maximumPending ?? 64, 'maximumPending', 65_536);
	const maximumBytes = count(options.maximumBytes ?? 1_048_576, 'maximumBytes', 16_777_216);
	count(options.notificationLimit ?? 32, 'notificationLimit', Number.MAX_SAFE_INTEGER);
	return Object.freeze({
		options: Object.freeze({ ...options, migrations: Object.freeze(migrations) }),
		maximumPending,
		maximumBytes,
		equal: options.equal ?? Object.is,
	});
}

/** A pending value is encoded and decoded before committing so restart yields the same application representation. */
async function prepare<Definition extends Contract>(
	configuration: Configuration<Definition>,
	value: ContractOutput<Definition>,
	signal: AbortSignal,
): Promise<DecodedSnapshot<ContractOutput<Definition>>> {
	signal.throwIfAborted();
	const encoded = bounded(await codec.write(configuration.options.value, value), configuration.maximumBytes);
	signal.throwIfAborted();
	const snapshot = SnapshotSchema.parse({
		format: 1,
		contract: configuration.options.contract,
		version: crypto.randomUUID(),
		value: encoded,
	});
	// A custom decoder may mutate its input. Lend it a separate finite JSON copy
	// so decoding cannot rewrite the candidate that storage will acknowledge.
	const decoded = await codec.read(configuration.options.value, bounded(snapshot.value, configuration.maximumBytes));
	signal.throwIfAborted();
	return { snapshot, value: decoded };
}

/** Validate saved envelopes and their application contract before lending a value to readers. */
async function decode<Definition extends Contract>(
	configuration: Configuration<Definition>,
	input: SnapshotType,
	signal: AbortSignal,
): Promise<DecodedSnapshot<ContractOutput<Definition>>> {
	const snapshot = SnapshotSchema.parse(input);
	if (snapshot.contract !== configuration.options.contract) {
		const selected = configuration.options.migrations?.find((entry) => entry.contract === snapshot.contract);
		if (selected === undefined) throw new TypeError('Stored state contract does not match.');
		const old = bounded(snapshot.value, configuration.maximumBytes);
		signal.throwIfAborted();
		const value = await selected.read(old);
		signal.throwIfAborted();
		const candidate = await prepare(configuration, value, signal);
		if (!await save(configuration.options.store, candidate.snapshot, snapshot.version, signal)) {
			throw new ConflictError(snapshot.version);
		}
		if (signal.aborted) throw new CommitError(candidate.snapshot.version, 'committed', signal.reason);
		return { ...candidate, committed: true };
	}
	const value = await codec.read(configuration.options.value, bounded(snapshot.value, configuration.maximumBytes));
	signal.throwIfAborted();
	return { snapshot, value };
}

/** Entering save makes failures potentially uncertain; a confirmed commit remains distinguishable after cancellation. */
async function save(
	store: Store,
	snapshot: SnapshotType,
	expectedVersion: string | undefined,
	signal: AbortSignal,
): Promise<boolean> {
	signal.throwIfAborted();
	const admitted = SnapshotSchema.parse(snapshot);
	const version = admitted.version;
	let accepted: boolean;
	try {
		accepted = await store.save(admitted, { expectedVersion, signal });
		if (typeof accepted !== 'boolean') {
			throw new TypeError('State store save must acknowledge true or report conflict with false.');
		}
	} catch (error) {
		throw new CommitError(version, 'unknown', error);
	}
	// A reported conflict remains authoritative even when cancellation happens
	// in the same turn. The existing owner must remember that its value is stale.
	if (!accepted) return false;
	if (signal.aborted) throw new CommitError(version, 'committed', signal.reason);
	return true;
}

// All snapshots share the platform codec. A UTF-16 string length is not a byte count.
const encoder = new TextEncoder();

/** Reject unrepresentable values before JSON.stringify can silently drop or coerce them. */
function bounded(input: unknown, maximumBytes: number): json.Value {
	const value = json.copy(input, { maximumDepth: 64, maximumNodes: 65_536, maximumStringCodeUnits: maximumBytes });
	if (encoder.encode(JSON.stringify(value)).byteLength > maximumBytes) {
		throw new RangeError('Stored state exceeds maximumBytes.');
	}
	return value;
}

/** Bounds describe retained work or encoded bytes, so fractional and non-finite policies cannot be accepted. */
function count(value: number, name: string, maximum: number): number {
	if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
		throw new RangeError(`${name} must be 1 through ${maximum}.`);
	}
	return value;
}

/** Detect untyped asynchronous updater misuse without relying on a realm's Promise constructor. */
function thenable(value: unknown): value is PromiseLike<unknown> {
	return (typeof value === 'object' && value !== null || typeof value === 'function') &&
		typeof (value as { readonly then?: unknown }).then === 'function';
}
export { configure, decode, prepare, save, thenable };
