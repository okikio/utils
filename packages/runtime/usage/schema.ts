/**
 * JSON form of a usage reading.
 *
 * JSON numbers lose exactness above 2^53, so every counter travels as base-10 text or `"unavailable"`. Readers keep
 * fields they do not know, so a newer writer that adds a counter does not break an older reader.
 *
 * @module
 */
import * as schema from '@okikio/schema';
import type { CounterType, UsageType } from './types.ts';

/** One counter on the wire: base-10 integer text or `"unavailable"`. */
const Counter = schema.union([
	schema.string({ pattern: /^(?:0|[1-9]\d*)$/u }),
	schema.literal('unavailable'),
]);

/** One object of counters that keeps unknown fields. */
function counters<const Keys extends readonly string[]>(keys: Keys) {
	return schema.object(
		Object.fromEntries(keys.map((key) => [key, Counter])) as { readonly [Key in Keys[number]]: typeof Counter },
		{ unknownKeys: 'preserve' },
	);
}

/** Portable schema of one encoded reading, with a Standard JSON Schema projection. */
export const UsageSchema: schema.JsonReader<UsageWireType, unknown> = schema.object({
	at: schema.string({ minLength: 1 }),
	scope: schema.oneOf(['process', 'cgroup']),
	cpu: counters(['userNs', 'systemNs', 'throttledNs'] as const),
	memory: counters(['rssBytes', 'peakBytes', 'currentBytes'] as const),
	io: counters(['readBytes', 'writeBytes'] as const),
	net: schema.object({
		scope: schema.literal('namespace'),
		rxBytes: Counter,
		txBytes: Counter,
	}, { unknownKeys: 'preserve' }),
	pressure: schema.optional(schema.object({
		cpuSomeAvg10: schema.number({ minimum: 0, maximum: 100 }),
		memorySomeAvg10: schema.number({ minimum: 0, maximum: 100 }),
		ioSomeAvg10: schema.number({ minimum: 0, maximum: 100 }),
	}, { unknownKeys: 'preserve' })),
}, { unknownKeys: 'preserve' }) as schema.JsonReader<UsageWireType, unknown>;

/** One counter on the wire. */
export type CounterWireType = string;

/** Encoded reading, as JSON carries it. Counters are base-10 text or `"unavailable"`. */
export interface UsageWireType {
	/** Reading instant as RFC 3339 text. */
	readonly at: string;
	/** Whether the counters belong to one process or to a cgroup. */
	readonly scope: 'process' | 'cgroup';
	/** CPU time in nanoseconds. */
	readonly cpu: {
		readonly userNs: CounterWireType;
		readonly systemNs: CounterWireType;
		readonly throttledNs: CounterWireType;
	};
	/** Memory levels in bytes. */
	readonly memory: {
		readonly rssBytes: CounterWireType;
		readonly peakBytes: CounterWireType;
		readonly currentBytes: CounterWireType;
	};
	/** Storage bytes. */
	readonly io: { readonly readBytes: CounterWireType; readonly writeBytes: CounterWireType };
	/** Network bytes of the namespace. */
	readonly net: { readonly scope: 'namespace'; readonly rxBytes: CounterWireType; readonly txBytes: CounterWireType };
	/** Pressure stall averages in percent. */
	readonly pressure?: { readonly cpuSomeAvg10: number; readonly memorySomeAvg10: number; readonly ioSomeAvg10: number };
}

/** Encode one reading for JSON. Counters become base-10 text. */
export function encode(value: UsageType): UsageWireType {
	const text = (counter: CounterType) => typeof counter === 'bigint' ? counter.toString() : counter;
	return {
		at: value.at,
		scope: value.scope,
		cpu: {
			userNs: text(value.cpu.userNs),
			systemNs: text(value.cpu.systemNs),
			throttledNs: text(value.cpu.throttledNs),
		},
		memory: {
			rssBytes: text(value.memory.rssBytes),
			peakBytes: text(value.memory.peakBytes),
			currentBytes: text(value.memory.currentBytes),
		},
		io: { readBytes: text(value.io.readBytes), writeBytes: text(value.io.writeBytes) },
		net: { scope: 'namespace', rxBytes: text(value.net.rxBytes), txBytes: text(value.net.txBytes) },
		...(value.pressure === undefined ? {} : { pressure: { ...value.pressure } }),
	};
}

/**
 * Check and decode one encoded reading.
 *
 * @throws {import('@okikio/schema').SchemaValidationError} When the input is not a reading.
 */
export function decode(input: unknown): UsageType {
	const wire = UsageSchema.parse(input);
	const exact = (counter: string): CounterType => counter === 'unavailable' ? counter : BigInt(counter);
	return Object.freeze({
		at: wire.at,
		scope: wire.scope,
		cpu: Object.freeze({
			userNs: exact(wire.cpu.userNs),
			systemNs: exact(wire.cpu.systemNs),
			throttledNs: exact(wire.cpu.throttledNs),
		}),
		memory: Object.freeze({
			rssBytes: exact(wire.memory.rssBytes),
			peakBytes: exact(wire.memory.peakBytes),
			currentBytes: exact(wire.memory.currentBytes),
		}),
		io: Object.freeze({ readBytes: exact(wire.io.readBytes), writeBytes: exact(wire.io.writeBytes) }),
		net: Object.freeze({ scope: 'namespace', rxBytes: exact(wire.net.rxBytes), txBytes: exact(wire.net.txBytes) }),
		...(wire.pressure === undefined ? {} : {
			pressure: Object.freeze({
				cpuSomeAvg10: wire.pressure.cpuSomeAvg10,
				memorySomeAvg10: wire.pressure.memorySomeAvg10,
				ioSomeAvg10: wire.pressure.ioSomeAvg10,
			}),
		}),
	});
}

export type { JsonReader } from '@okikio/schema';
