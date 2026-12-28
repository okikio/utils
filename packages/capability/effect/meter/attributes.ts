/**
 * Check reading attributes against the attributes a meter declares.
 *
 * Two writers can name one dimension in two ways, such as `region` and `zone`. A declaration gives each attribute one
 * name, one type and a cardinality. Checks follow three rules:
 *
 * - A missing required attribute or a value of the wrong type adds a diagnostic to the reading.
 * - An attribute the meter does not declare stays on the reading. The meter warns once, so a newer writer does not
 *   break an older reader.
 * - A `low` attribute keeps at most `limit` distinct values per meter per hour. Only the grouped view uses `other`.
 *
 * @module
 */
import * as instrument from '@okikio/telemetry/instrument';
import type { MeterValueReadingType } from './schema.ts';
import type { Instrument } from '@okikio/telemetry/instrument';
import type { AttributeDeclarationType, AttributeSchemaType, AttributeValueType, MeterDefinition } from './types.ts';

/** Distinct values a `low` attribute keeps per hour when its declaration sets no limit. */
export const DEFAULT_LIMIT = 64;

/** Group for excess values of a low-cardinality attribute. */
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

type Issue = 'missing' | 'invalid' | 'overflow';

/** Prepare the names and deprecation links once per frozen declaration. */
const declarations = new WeakMap<AttributeSchemaType, readonly [string, AttributeDeclarationType][]>();

function entries(schema: AttributeSchemaType) {
	let result = declarations.get(schema);
	if (!result) {
		result = Object.entries(schema);
		declarations.set(schema, result);
	}
	return result;
}

/** Keep raw facts even when one dimension is missing, invalid or above its hourly group limit. */
export function check(
	ctx: { readonly instrument?: Instrument } | undefined,
	definition: MeterDefinition,
	attributes: Readonly<Record<string, AttributeValueType>> | undefined,
	at: number,
): MeterValueReadingType['issues'] {
	const schema = definition.attributes;
	if (!schema) return;
	const state = stateOf(definition, at);
	const observe = instrument.get(ctx);
	const issues: Record<string, Issue> = Object.create(null);
	const current = read(definition, attributes);
	for (const [name, declaration] of entries(schema)) {
		const value = current[name];
		if (value === undefined) {
			if (declaration.required) issues[name] = 'missing';
		} else if (!valid(declaration, value)) {
			issues[name] = 'invalid';
		} else if (
			declaration.cardinality !== 'high' && !withinLimit(observe, definition, state, name, declaration, value)
		) {
			issues[name] = 'overflow';
		}
	}
	for (const name of Object.keys(attributes ?? {})) {
		if (Object.hasOwn(schema, name) || state.unknown.has(name)) continue;
		if (state.unknown.size < UNKNOWN_MEMORY) state.unknown.add(name);
		observe.notice('meter.attribute.unknown', { meter: definition.id, attribute: name }, 'warning');
	}
	return Object.keys(issues).length ? Object.freeze(issues) : undefined;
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
	const output: Record<string, AttributeValueType> = Object.create(null);
	for (const [name, value] of Object.entries(attributes ?? {})) {
		if (value !== undefined) output[name] = value;
	}
	for (const [name, declaration] of definition.attributes ? entries(definition.attributes) : []) {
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
	issues?: MeterValueReadingType['issues'],
): Readonly<Record<string, AttributeValueType>> {
	const output: Record<string, AttributeValueType> = Object.create(null);
	const current = read(definition, attributes);
	for (const [name, declaration] of definition.attributes ? entries(definition.attributes) : []) {
		const value = current[name];
		if (
			(declaration.cardinality ?? 'low') === 'low' && declaration.deprecated === undefined && value !== undefined &&
			valid(declaration, value)
		) {
			if (issues?.[name] === 'invalid' || issues?.[name] === 'missing') continue;
			output[name] = issues?.[name] === 'overflow' ? OVERFLOW : value;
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

/** Check a stored scalar before treating it as a grouping dimension. */
function valid(declaration: AttributeDeclarationType, value: AttributeValueType): boolean {
	if (declaration.type === 'string') return typeof value === 'string';
	if (declaration.type === 'boolean') return typeof value === 'boolean';
	return typeof value === 'number' && Number.isSafeInteger(value);
}

/** Track the hourly group budget without overwriting a measured value. */
function withinLimit(
	observe: Instrument,
	definition: MeterDefinition,
	state: StateType,
	name: string,
	declaration: AttributeDeclarationType,
	value: AttributeValueType,
): boolean {
	let seen = state.seen.get(name);
	if (seen === undefined) state.seen.set(name, seen = new Set());
	if (seen.has(value)) return true;
	if (seen.size < (declaration.limit ?? DEFAULT_LIMIT)) {
		seen.add(value);
		return true;
	}
	if (!state.overflowed.has(name)) {
		state.overflowed.add(name);
		observe.notice('meter.attribute.overflow', { meter: definition.id, attribute: name }, 'warning');
	}
	return false;
}
