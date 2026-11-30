/**
 * Check reading attributes against the attributes a meter declares.
 *
 * Two writers can name one dimension in two ways, such as `region` and `zone`. A declaration gives each attribute one
 * name, one type and a cardinality. Checks follow three rules:
 *
 * - A missing required attribute or a value of the wrong type rejects the reading.
 * - An attribute the meter does not declare stays on the reading. The meter warns once, so a newer writer does not
 *   break an older reader.
 * - A `low` attribute keeps at most `limit` distinct values per meter per hour. Later new values become `other`.
 *
 * @module
 */
import * as instrument from '@okikio/telemetry/instrument';
import type { Instrument } from '@okikio/telemetry/instrument';
import type { AttributeDeclarationType, AttributeSchemaType, AttributeValueType, MeterDefinition } from './types.ts';

/** Distinct values a `low` attribute keeps per hour when its declaration sets no limit. */
export const DEFAULT_LIMIT = 64;

/** Value that replaces a `low` attribute value above its hourly limit. */
export const OVERFLOW = 'other';

/** Largest count of unknown attribute names one meter remembers for its warn-once rule. */
const UNKNOWN_MEMORY = 256;

/** One hour in milliseconds; the cardinality window. */
const HOUR = 3_600_000;

/** Process-local state of one meter definition. */
interface StateType {
	/** Unknown names already reported. */
	readonly unknown: Set<string>;
	/** Start of the current hour window in epoch milliseconds. */
	window: number;
	/** Distinct values seen per `low` attribute in the current window. */
	readonly seen: Map<string, Set<AttributeValueType>>;
	/** Attributes whose overflow was reported in the current window. */
	readonly overflowed: Set<string>;
}

const states = new WeakMap<MeterDefinition, StateType>();

/**
 * Reject a declaration that cannot be checked.
 *
 * @throws {TypeError} When a name, type, cardinality or deprecation is not valid.
 */
export function assertSchema(schema: AttributeSchemaType): void {
	if (schema === null || typeof schema !== 'object') throw new TypeError('Meter attributes must be an object.');
	for (const [name, declaration] of Object.entries(schema)) {
		if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new TypeError(`Invalid attribute name ${JSON.stringify(name)}.`);
		if (!['string', 'integer', 'boolean'].includes(declaration.type)) {
			throw new TypeError(`Attribute ${name} has an invalid type.`);
		}
		if (declaration.cardinality !== undefined && !['low', 'high'].includes(declaration.cardinality)) {
			throw new TypeError(`Attribute ${name} has an invalid cardinality.`);
		}
		if (declaration.limit !== undefined && (!Number.isSafeInteger(declaration.limit) || declaration.limit < 1)) {
			throw new TypeError(`Attribute ${name} limit must be a positive integer.`);
		}
		const use = declaration.deprecated?.use;
		if (use !== undefined && schema[use] === undefined) {
			throw new TypeError(`Attribute ${name} names an undeclared replacement ${JSON.stringify(use)}.`);
		}
	}
}

/**
 * Check and normalise the attributes of one reading before it is recorded.
 *
 * The result is a new object. Unknown attributes stay, and a warning is sent once per meter and name. A `low` value
 * above the hourly limit becomes `other`, and a warning is sent once per hour and attribute.
 *
 * @param at Epoch milliseconds of the reading, from the context clock.
 * @throws {TypeError} When a required attribute is missing or a value has the wrong type.
 */
export function check(
	ctx: { readonly instrument?: Instrument } | undefined,
	definition: MeterDefinition,
	attributes: Readonly<Record<string, AttributeValueType>> | undefined,
	at: number,
): Readonly<Record<string, AttributeValueType>> | undefined {
	const schema = definition.attributes;
	if (schema === undefined) return attributes;
	const output: Record<string, AttributeValueType> = { ...attributes };
	const state = stateOf(definition, at);
	const observe = instrument.get(ctx);
	for (const [name, declaration] of Object.entries(schema)) {
		const value = output[name];
		if (value === undefined) {
			if (declaration.required === true) {
				throw new TypeError(`Meter ${definition.id} requires attribute ${name}.`);
			}
			continue;
		}
		assertType(definition.id, name, declaration, value);
		if ((declaration.cardinality ?? 'low') === 'low') {
			output[name] = bound(observe, definition, state, name, declaration, value);
		}
	}
	for (const name of Object.keys(output)) {
		if (schema[name] !== undefined || state.unknown.has(name)) continue;
		if (state.unknown.size < UNKNOWN_MEMORY) state.unknown.add(name);
		observe.notice('meter.attribute.unknown', { meter: definition.id, attribute: name }, 'warning');
	}
	return output;
}

/**
 * Read the attributes of a stored reading with deprecated names copied to their replacements.
 *
 * The deprecated name stays, so an older reader that still uses it keeps working. A value already present under the
 * new name wins.
 */
export function read(
	definition: MeterDefinition,
	attributes: Readonly<Partial<Record<string, AttributeValueType>>> | undefined,
): Readonly<Record<string, AttributeValueType>> {
	const output: Record<string, AttributeValueType> = {};
	for (const [name, value] of Object.entries(attributes ?? {})) {
		if (value !== undefined) output[name] = value;
	}
	for (const [name, declaration] of Object.entries(definition.attributes ?? {})) {
		const use = declaration.deprecated?.use;
		const value = output[name];
		if (use !== undefined && value !== undefined && output[use] === undefined) output[use] = value;
	}
	return output;
}

/**
 * Keep only the attributes a rollup may group by: the declared `low` attributes.
 *
 * `high` attributes such as an operation id stay on the raw record and never become a rollup dimension. A meter that
 * declares no attributes gives an empty group.
 */
export function group(
	definition: MeterDefinition,
	attributes: Readonly<Partial<Record<string, AttributeValueType>>> | undefined,
): Readonly<Record<string, AttributeValueType>> {
	const output: Record<string, AttributeValueType> = {};
	const current = read(definition, attributes);
	for (const [name, declaration] of Object.entries(definition.attributes ?? {})) {
		const value = current[name];
		if ((declaration.cardinality ?? 'low') === 'low' && declaration.deprecated === undefined && value !== undefined) {
			output[name] = value;
		}
	}
	return output;
}

/** Return the state of a definition, starting a new window when the hour changed. */
function stateOf(definition: MeterDefinition, at: number): StateType {
	const window = Math.floor(at / HOUR) * HOUR;
	let state = states.get(definition);
	if (state === undefined) {
		state = { unknown: new Set(), window, seen: new Map(), overflowed: new Set() };
		states.set(definition, state);
	} else if (state.window !== window) {
		state.window = window;
		state.seen.clear();
		state.overflowed.clear();
	}
	return state;
}

/** Reject a value whose type differs from its declaration. */
function assertType(id: string, name: string, declaration: AttributeDeclarationType, value: AttributeValueType): void {
	const valid = declaration.type === 'string'
		? typeof value === 'string'
		: declaration.type === 'boolean'
		? typeof value === 'boolean'
		: typeof value === 'number' && Number.isSafeInteger(value);
	if (!valid) throw new TypeError(`Meter ${id} attribute ${name} must be ${declaration.type}.`);
}

/** Keep a value inside the hourly distinct-value limit, or replace it with `other`. */
function bound(
	observe: Instrument,
	definition: MeterDefinition,
	state: StateType,
	name: string,
	declaration: AttributeDeclarationType,
	value: AttributeValueType,
): AttributeValueType {
	let seen = state.seen.get(name);
	if (seen === undefined) state.seen.set(name, seen = new Set());
	if (seen.has(value)) return value;
	if (seen.size < (declaration.limit ?? DEFAULT_LIMIT)) {
		seen.add(value);
		return value;
	}
	if (!state.overflowed.has(name)) {
		state.overflowed.add(name);
		observe.notice('meter.attribute.overflow', { meter: definition.id, attribute: name }, 'warning');
	}
	return OVERFLOW;
}
