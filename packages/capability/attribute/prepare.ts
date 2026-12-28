/** Prepare one bounded attribute record and its typed projection. @module */
import * as record from '@okikio/collection/record';
import * as json from '@okikio/collection/record/json';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import { declarations } from './definition.ts';
import type { AttributeIssue, AttributeOutput, AttributeUses, PreparedAttributes } from './types.ts';

/** Per-reading limits bound observation size; they never select analytical dimensions. */
const MAXIMUM_FIELDS = 256;
const RAW_READING_BYTES = 65_536;
const JSON_LIMITS = Object.freeze({
	maximumDepth: 16,
	maximumNodes: 16_384,
	maximumStringCodeUnits: RAW_READING_BYTES,
});
/** The wire record owns its JSON containers and retains every supplied literal key. */
type Values = Readonly<Record<string, json.Value>>;
/** A stronger problem replaces a weaker one at the same literal key. */
const priorities = Object.freeze({
	'unknown-attribute': 0,
	'invalid-attribute': 1,
	'missing-attribute': 2,
	'conflicting-attribute': 3,
});

/** Copy plain own data before reading fields. Ordinary map getters never execute during admission. */
function admit(input: unknown): Record<string, unknown> {
	try {
		record.assert(input, 'meter attributes');
		if (Object.keys(input).length > MAXIMUM_FIELDS) throw new RangeError('Meter attributes exceed 256 fields.');
		return Object.assign(Object.create(null), input);
	} catch (error) {
		if (error instanceof TypeError || error instanceof RangeError) schema.reject(error.message);
		throw error;
	}
}

/** Copy the structural JSON profile that portable projections can express exactly. */
function structural(input: unknown): Values {
	try {
		const value = json.copy(input, JSON_LIMITS);
		record.assert(value, 'meter attributes');
		if (Object.keys(value).length > MAXIMUM_FIELDS) throw new RangeError('Meter attributes exceed 256 fields.');
		return value as Values;
	} catch (error) {
		if (error instanceof TypeError || error instanceof RangeError) schema.reject(error.message);
		throw error;
	}
}

/** Meter admission adds its byte allowance to structural JSON checks without changing generic relay validation. */
export function bounded(input: unknown): Values {
	const value = structural(input);
	if (new TextEncoder().encode(JSON.stringify(value)).byteLength > RAW_READING_BYTES) {
		schema.reject('Meter attributes exceed 65536 encoded bytes.');
	}
	return value;
}

/** Copy JSON application values before the first await; explicit native codecs own their non-JSON input snapshot. */
function snapshot(input: unknown, options: json.Options = JSON_LIMITS): unknown {
	try {
		return json.copy(input, options);
	} catch (error) {
		if (error instanceof TypeError) return nativeSnapshot(input, options);
		throw error;
	}
}

/** Copy ordinary application containers while borrowing only opaque native leaves for their declared codec. */
function nativeSnapshot(input: unknown, options: json.Options): unknown {
	/** Expanded visits count repeated references separately; native leaves count as one borrowed value. */
	let nodes = 0;
	/** Text allowance includes property names and string values. */
	let units = 0;
	/** Only the active container path is retained, so shared acyclic values can be copied independently. */
	const ancestors = new Set<object>();
	/** Count keys as well as values before retaining text. */
	const text = (value: string): string => {
		units += value.length;
		if (units > (options.maximumStringCodeUnits ?? RAW_READING_BYTES)) {
			throw new RangeError('Meter application value exceeds maximumStringCodeUnits.');
		}
		return value;
	};
	/** Opaque classes remain codec-owned; plain containers cannot conceal getters, cycles or sparse arrays. */
	const visit = (value: unknown, depth: number): unknown => {
		if (++nodes > (options.maximumNodes ?? JSON_LIMITS.maximumNodes)) {
			throw new RangeError('Meter application value exceeds maximumNodes.');
		}
		if (typeof value === 'string') return text(value);
		if (value === null || typeof value !== 'object') return value;
		const plain = Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null;
		if (!plain && !Array.isArray(value)) return value;
		if (depth >= (options.maximumDepth ?? JSON_LIMITS.maximumDepth)) {
			throw new RangeError('Meter application value exceeds maximumDepth.');
		}
		if (ancestors.has(value)) throw new TypeError('Meter application containers must not contain cycles.');
		if (Object.getOwnPropertySymbols(value).length !== 0) {
			throw new TypeError('Meter application containers cannot contain symbols.');
		}
		ancestors.add(value);
		try {
			if (Array.isArray(value)) {
				if (Object.getOwnPropertyNames(value).length !== value.length + 1) {
					throw new TypeError('Meter application arrays require dense own data elements.');
				}
				const output: unknown[] = [];
				for (let index = 0; index < value.length; index++) {
					const descriptor = Object.getOwnPropertyDescriptor(value, index);
					if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) {
						throw new TypeError('Meter application arrays require dense own data elements.');
					}
					output.push(visit(descriptor.value, depth + 1));
				}
				return output;
			}
			record.assert(value, 'meter application container');
			const output: Record<string, unknown> = Object.create(null);
			for (const [name, entry] of Object.entries(value)) output[text(name)] = visit(entry, depth + 1);
			return output;
		} finally {
			ancestors.delete(value);
		}
	};
	return visit(input, 0);
}

/**
 * Encode explicitly declared application codecs once. Expected encoder rejection retains the original JSON value,
 * which the checked projection diagnoses later. Unsupported native values and resource limits still reject.
 */
async function write(uses: AttributeUses, input: unknown): Promise<Values | undefined> {
	if (input === undefined) return undefined;
	const values = admit(input);
	const definitions = new Map(uses.map((entry) => [entry.definition.id, entry.definition.value]));
	// Capture every JSON sibling before a delayed codec can yield to producer mutations.
	for (const [name, value] of Object.entries(values)) {
		const definition = definitions.get(name);
		const usesCodec = definition !== undefined && codec.is(definition);
		values[name] = usesCodec ? snapshot(value) : json.copy(value, JSON_LIMITS);
	}
	for (const [name, value] of Object.entries(values)) {
		const definition = definitions.get(name);
		if (definition === undefined || !codec.is(definition)) continue;
		try {
			values[name] = await codec.write(definition, snapshot(value));
		} catch (error) {
			if (!(error instanceof schema.SchemaValidationError)) throw error;
			// Keeping an invalid portable value is useful evidence; an opaque failed application value is not portable.
			values[name] = json.copy(value, JSON_LIMITS);
		}
	}
	return bounded(values);
}

/** Per-call candidates and diagnostics are discarded after producing the immutable result. */
interface Inspection {
	/** Original or unambiguously projected wire values; no insertion changes the raw record. */
	readonly candidates: Map<string, json.Value>;
	/** At most one issue for each supplied or declared literal key. */
	readonly issues: Map<string, AttributeIssue>;
}

/** Replace weaker diagnostics without allowing declaration order to choose a competing value. */
function report(inspection: Inspection, code: AttributeIssue['code'], name: string): void {
	const prior = inspection.issues.get(name);
	if (prior === undefined || priorities[code] > priorities[prior.code]) inspection.issues.set(name, issue(code, name));
}

/** Compare bounded JSON independently of property insertion order. This does not normalize the saved values. */
function same(left: json.Value, right: json.Value): boolean {
	return json.stringify(left, { ...JSON_LIMITS, maximumBytes: RAW_READING_BYTES }) ===
		json.stringify(right, { ...JSON_LIMITS, maximumBytes: RAW_READING_BYTES });
}

/** Select candidates from original keys only; inferred replacements never become sources for another alias. */
function inspect(uses: AttributeUses, raw: Values): Inspection {
	const inspection: Inspection = { candidates: new Map(), issues: new Map() };
	const names = new Set(uses.map((entry) => entry.definition.id));
	if (uses.length !== 0) {
		for (const name of Object.keys(raw)) if (!names.has(name)) report(inspection, 'unknown-attribute', name);
	}
	for (const entry of uses) {
		const name = entry.definition.id;
		const aliases = uses.filter((source) =>
			source.deprecated?.use === name && Object.hasOwn(raw, source.definition.id)
		);
		const present = Object.hasOwn(raw, name);
		if (present) inspection.candidates.set(name, raw[name]!);
		if (aliases.length !== 0) {
			const candidate = present ? raw[name]! : raw[aliases[0]!.definition.id]!;
			if (aliases.some((source) => !same(candidate, raw[source.definition.id]!))) {
				report(inspection, 'conflicting-attribute', name);
			} else if (!present) inspection.candidates.set(name, candidate);
		}
		if (entry.required && !inspection.candidates.has(name)) report(inspection, 'missing-attribute', name);
	}
	return inspection;
}

/** Produce stable UTF-16 name order, matching JavaScript property-name comparison rather than locale collation. */
function result(inspection: Inspection, values: Record<string, unknown>) {
	const issues = [...inspection.issues.values()].sort((left, right) => {
		if (left.path[1] < right.path[1]) return -1;
		return left.path[1] > right.path[1] ? 1 : 0;
	});
	return Object.freeze({ values: Object.freeze(values), issues: Object.freeze(issues) });
}

/**
 * Capture one set of attributes for recording and return the checked values and any issues.
 *
 * A required browser that is missing produces a diagnostic. The measurement and all
 * representable supplied attributes can still be saved. This operation performs no I/O.
 */
export async function prepare<const Uses extends AttributeUses>(
	input: Uses,
	attributes?: Readonly<Record<string, unknown>>,
): Promise<PreparedAttributes<Uses>> {
	const uses = declarations(input);
	const captured = await write(uses, attributes);
	const raw = captured ?? Object.freeze(Object.create(null) as Values);
	return await project(uses, raw);
}

/** Read stored attributes without encoding application values again. */
export async function read<const Uses extends AttributeUses>(
	uses: Uses,
	input?: unknown,
): Promise<PreparedAttributes<Uses>> {
	return await project(uses, input === undefined ? Object.freeze(Object.create(null) as Values) : bounded(input));
}

async function project<const Uses extends AttributeUses>(uses: Uses, raw: Values): Promise<PreparedAttributes<Uses>> {
	const inspection = inspect(uses, raw);
	const values: Record<string, unknown> = Object.create(null);
	for (const entry of uses) {
		const name = entry.definition.id;
		if (!inspection.candidates.has(name)) continue;
		try {
			values[name] = await codec.read(entry.definition.value, json.copy(inspection.candidates.get(name), JSON_LIMITS));
		} catch (error) {
			if (!(error instanceof schema.SchemaValidationError)) throw error;
			report(inspection, 'invalid-attribute', name);
		}
	}
	const checked = result(inspection, values);
	return Object.freeze({ raw, values: checked.values as AttributeOutput<Uses>, issues: checked.issues });
}

/** Stable explanations also used by native meter producers. */
const messages = Object.freeze({
	'missing-attribute': 'Required attribute is missing.',
	'invalid-attribute': 'Attribute does not match its declared schema.',
	'unknown-attribute': 'Attribute has no declaration.',
	'conflicting-attribute': 'Historical attributes disagree with the canonical attribute.',
});

/** Construct an immutable issue without retaining producer containers or embedding their values. */
function issue(code: AttributeIssue['code'], name: string): AttributeIssue {
	return Object.freeze({ code, path: Object.freeze(['attributes', name] as const), message: messages[code] });
}
