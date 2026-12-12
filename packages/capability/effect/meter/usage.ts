/**
 * Record the standard usage meters from one usage delta.
 *
 * @module
 */
import type { UsageDeltaType } from '@okikio/runtime/usage';
import type { EffectContext, EffectOccurrence } from '../mod.ts';
import { type BatchResultType, record } from './mod.ts';
import * as standard from './standard.ts';
import type { AttributeValueType, MeterDefinition } from './types.ts';

/** Options of `usage()`. */
export interface UsageOptionsType {
	/** Stable key of the measured work. Each reading gets the key `<key>:<meter id>`. */
	readonly key: string;
	/** Attributes added to every reading, such as a job kind. */
	readonly attributes?: Readonly<Record<string, AttributeValueType>>;
	/** Meters to record. Defaults to every standard meter that a usage delta can fill. */
	readonly meters?: readonly MeterDefinition[];
}

/**
 * Record each available counter of a usage delta as its standard meter.
 *
 * A counter that is `'unavailable'` gives no reading, because a missing value is not zero usage. Readings are recorded
 * in order, one at a time; a rejection stops the rest and rejects.
 */
export async function usage(
	ctx: EffectContext,
	delta: UsageDeltaType,
	options: UsageOptionsType,
): Promise<readonly EffectOccurrence[]> {
	const result = await usageBatch(ctx, delta, options);
	if (result.status === 'partial') throw result.error;
	return result.accepted;
}

/**
 * Record available counters in selection order. On failure, keep the accepted prefix and the original error.
 * The rejected index counts available readings only. Validate the selection before contacting the recipient.
 */
export async function usageBatch(
	ctx: EffectContext,
	delta: UsageDeltaType,
	options: UsageOptionsType,
): Promise<BatchResultType> {
	const values = new Map<MeterDefinition, bigint | 'unavailable'>([
		[standard.CpuUser, delta.cpu.userNs],
		[standard.CpuSystem, delta.cpu.systemNs],
		[standard.CpuThrottled, delta.cpu.throttledNs],
		[standard.MemoryPeak, delta.memory.peakBytes],
		[standard.IoRead, delta.io.readBytes],
		[standard.IoWrite, delta.io.writeBytes],
		[standard.NetRx, delta.net.rxBytes],
		[standard.NetTx, delta.net.txBytes],
		[standard.Wall, delta.wallNs],
	]);
	const selected = [...(options.meters ?? values.keys())];
	const measurement = Object.freeze({ from: delta.from, to: delta.to, scope: delta.scope });
	const attributes = options.attributes && Object.freeze({ ...options.attributes });
	const key = options.key;
	for (const definition of selected) {
		if (!values.has(definition)) {
			throw new TypeError(`Meter ${definition.id} is not a standard meter of a usage delta.`);
		}
	}
	const occurrences: EffectOccurrence[] = [];
	for (const definition of selected) {
		const value = values.get(definition)!;
		if (value === 'unavailable') continue;
		try {
			occurrences.push(
				await record(ctx, definition, value, {
					key: `${key}:${definition.id}`,
					measurement,
					...(attributes === undefined ? {} : { attributes }),
				}),
			);
		} catch (error) {
			return Object.freeze({
				status: 'partial',
				accepted: Object.freeze(occurrences),
				rejectedIndex: occurrences.length,
				error,
			});
		}
	}
	return Object.freeze({ status: 'accepted', accepted: Object.freeze(occurrences) });
}
