/**
 * Portable contracts of `@okikio/capability`: what other languages read and write.
 *
 * | Contract | Shape |
 * | --- | --- |
 * | `capability.effect.envelope` | A stored effect occurrence: `id`, `key` and a JSON `value` |
 * | `capability.meter.reading` | A meter reading: a number, an RFC 3339 instant and optional attributes |
 * | `capability.session.reference` | A saved session reference: ids, owner generation, optional host |
 * | `capability.session.policy` | Session lease and borrow limits, with `maximumBorrows` defaulting to 1 |
 *
 * `effects(definitions)` adds one envelope contract per effect, whose `value` is that effect's own schema. The
 * repository task `mise run contracts` exports `contracts` to `contracts/**`, and the Rust generator reads them there.
 *
 * @example
 * ```ts
 * import * as effects from '@okikio/capability/effect';
 * import { contracts, effects as effectContracts } from '@okikio/capability/effect/export';
 * import * as schema from '@okikio/schema';
 * const Saved = effects.define({ id: 'file.saved', value: schema.object({ path: schema.string() }) });
 * const all = [...contracts, ...effectContracts([Saved])];
 * ```
 *
 * @module
 */
import * as schema from '@okikio/schema';
import * as wire from '@okikio/schema/wire';
import * as contract from '@okikio/schema/contract';
import type { ContractType } from '@okikio/schema/contract';

/** Contract types, so readers of this module need no second import. */
export type * from '@okikio/schema/contract';
/** JSON types used by contract cases and the json rule. */
export type { JsonOptions, JsonValue } from '@okikio/schema';
import type { Reader } from '@okikio/schema';
import { MeterReadingSchema } from './meter/schema.ts';
import { PolicySchema, ReferenceSchema } from '../resource/session/schema.ts';
import type { EffectDefinition } from './types.ts';

/** Largest envelope text a reader accepts, in UTF-8 bytes. */
const ENVELOPE_BYTES = 1_048_576;

/** A stored effect occurrence with any JSON value. A receiving host validates the value with the effect's schema. */
export const envelope: ContractType = contract.define(
	'capability.effect.envelope',
	1,
	wire.object({
		id: contract.length({ minimum: 1, maximum: 256 }),
		key: contract.length({ minimum: 1, maximum: 512 }),
		value: contract.json({ maximumDepth: 64, maximumNodes: 100_000 }),
	}),
	{
		area: 'capability/effect',
		description: 'A stored effect occurrence: the effect id, the retry-stable key and the JSON value.',
		limits: { bytes: ENVELOPE_BYTES, depth: 66 },
		fixtures: {
			accept: [
				{ name: 'object value', input: { id: 'file.saved', key: 'run-1/save', value: { path: '/a.txt' } } },
				{ name: 'null value', input: { id: 'heartbeat', key: 'k', value: null } },
			],
			reject: [
				{ name: 'empty id', input: { id: '', key: 'k', value: 1 } },
				{ name: 'missing value', input: { id: 'heartbeat', key: 'k' } },
				{ name: 'number key', input: { id: 'heartbeat', key: 1, value: 1 } },
			],
		},
	},
);

/** A meter reading with a number value. Integer and decimal kinds are not exported yet; their checks are closures. */
export const reading: ContractType = contract.define('capability.meter.reading', 1, MeterReadingSchema, {
	area: 'capability/meter',
	description: 'One meter reading: a finite number, the RFC 3339 instant it was observed and optional attributes.',
	limits: { bytes: 65_536, depth: 4 },
	fixtures: {
		accept: [
			{ name: 'utc', input: { value: 12.5, at: '2026-11-30T12:00:00Z' } },
			{
				name: 'offset and attributes',
				input: {
					value: 3,
					at: '2024-02-29T23:59:59.123456789123+05:30',
					attributes: { region: 'eu', cores: 4, cached: true },
				},
			},
		],
		reject: [
			{ name: 'no offset', input: { value: 1, at: '2026-11-30T12:00:00' } },
			{ name: 'not a leap year', input: { value: 1, at: '2026-02-29T00:00:00Z' } },
			{ name: 'leap second', input: { value: 1, at: '2026-12-31T23:59:60Z' } },
			{ name: 'text value', input: { value: '1', at: '2026-11-30T12:00:00Z' } },
			{ name: 'nested attribute', input: { value: 1, at: '2026-11-30T12:00:00Z', attributes: { a: { b: 1 } } } },
		],
	},
});

/** A saved session reference. Read exact: a reference never carries fields its owner does not know. */
export const reference: ContractType = contract.define('capability.session.reference', 1, ReferenceSchema, {
	area: 'capability/session',
	description: 'A saved reference to one resource session: never the resource itself or a borrow token.',
	read: 'exact',
	limits: { bytes: 4_096, depth: 3 },
	fixtures: {
		accept: [
			{
				name: 'without host',
				input: { id: 's-1', resource: 'browser', owner: { id: 'worker-a', generation: 3 }, incarnation: 'r-9' },
			},
			{
				name: 'with host',
				input: {
					id: 's-2',
					resource: 'browser',
					owner: { id: 'worker-a', generation: 1 },
					incarnation: 'r-1',
					host: { pool: 'pool-a', id: 'host-7' },
				},
			},
		],
		reject: [
			{
				name: 'null host',
				input: { id: 's', resource: 'r', owner: { id: 'o', generation: 1 }, incarnation: 'i', host: null },
			},
			{
				name: 'generation zero',
				input: { id: 's', resource: 'r', owner: { id: 'o', generation: 0 }, incarnation: 'i' },
			},
			{ name: 'empty id', input: { id: '', resource: 'r', owner: { id: 'o', generation: 1 }, incarnation: 'i' } },
			{
				name: 'unknown field',
				input: { id: 's', resource: 'r', owner: { id: 'o', generation: 1 }, incarnation: 'i', token: 'x' },
			},
		],
	},
});

/** Session lease and borrow limits. Read exact, because a policy is configuration. */
export const policy: ContractType = contract.define('capability.session.policy', 1, PolicySchema, {
	area: 'capability/session',
	description: 'Lease, idle and borrow limits of one resource session, in whole milliseconds.',
	read: 'exact',
	limits: { bytes: 1_024, depth: 1 },
	fixtures: {
		accept: [
			{
				name: 'default borrows',
				input: { leaseMs: 30, idleMs: 60, borrowMs: 90 },
				output: { leaseMs: 30, idleMs: 60, borrowMs: 90, maximumBorrows: 1 },
			},
			{ name: 'shared', input: { leaseMs: 30_000, idleMs: 86_400_000, borrowMs: 1_000, maximumBorrows: 128 } },
		],
		reject: [
			{ name: 'lease too short', input: { leaseMs: 29, idleMs: 60, borrowMs: 90 } },
			{ name: 'too many borrows', input: { leaseMs: 30, idleMs: 60, borrowMs: 90, maximumBorrows: 129 } },
			{ name: 'fraction', input: { leaseMs: 30.5, idleMs: 60, borrowMs: 90 } },
		],
	},
});

/** Every contract of this package, in a stable order. */
export const contracts: readonly ContractType[] = Object.freeze([envelope, reading, reference, policy]);

/**
 * One envelope contract per effect: `capability.effect.<id>`, whose `value` is the effect's own schema.
 *
 * @throws {contract.ContractError} When an effect id is not dot-separated lower-case words, or an effect value is not a
 * reader with a JSON Schema projection.
 */
export function effects(definitions: Iterable<EffectDefinition>): readonly ContractType[] {
	const list: ContractType[] = [];
	for (const definition of definitions) {
		const id = `capability.effect.${definition.id}`;
		const value = definition.value as unknown as Reader<unknown>;
		if (typeof value?.parse !== 'function') {
			throw new contract.ContractError(id, 'the effect value must be a reader; export the wire schema of a codec.');
		}
		list.push(contract.define(
			id,
			1,
			wire.object({ id: schema.literal(definition.id), key: contract.length({ minimum: 1, maximum: 512 }), value }),
			{
				area: 'capability/effect',
				...(definition.description === undefined ? {} : { description: definition.description }),
				limits: { bytes: ENVELOPE_BYTES },
			},
		));
	}
	return Object.freeze(list);
}
