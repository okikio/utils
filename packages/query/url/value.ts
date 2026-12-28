/** Bounded typed values for query operands. Field schemas still own the accepted meaning. @module */

/** Resource limits for one structured operand, independent of the expression tree. */
export interface QueryValueLimits {
	/** Maximum text, object-key or bigint decimal length. @default 4096 */
	readonly maximumValueLength?: number;
	/** Maximum nested object/array depth, counting the root as one. @default 8 */
	readonly maximumValueDepth?: number;
	/** Maximum values and object keys visited in one operand. @default 1024 */
	readonly maximumValueNodes?: number;
	/** Maximum UTF-8 bytes in a complete tagged operand. @default 65536 */
	readonly maximumValueBytes?: number;
}

/** Reserved prefix separating typed data from legacy scalar text. */
const prefix = '~json:';

/** Recognize a typed value without asserting that its payload is valid. */
export function isTagged(value: unknown): value is `~json:${string}` {
	return typeof value === 'string' && value.startsWith(prefix);
}

/**
 * Encode a bounded value without invoking accessors or custom JSON methods.
 * Literal objects use an object tag, so keys such as `$date` remain ordinary
 * data. Object keys are sorted by code units; array order and scalar types stay.
 */
export function encodeValue(value: unknown, limits: QueryValueLimits = {}): string {
	const output = prefix + JSON.stringify(convert(value, bounds(limits), false));
	assertBytes(output, limits);
	return output;
}

/** Decode a tagged operand; untagged values retain the legacy/schema path. */
export function decodeValue(
	value: unknown,
	maximumLength: number,
	maximumValues: number,
	limits: QueryValueLimits = {},
): unknown {
	if (!isTagged(value)) return value;
	const checked = bounds({ ...limits, maximumValueLength: maximumLength });
	assertBytes(value, checked);
	const output = convert(JSON.parse(value.slice(prefix.length)), checked, true);
	if (Array.isArray(output) && output.length > maximumValues) throw new TypeError('Too many typed filter values.');
	return output;
}

/**
 * Copy bounded query data without sharing caller-owned arrays, records or Dates.
 * Records and arrays are frozen. A Date is a fresh ordinary Date: its setters
 * still work, so callers must own that copy rather than infer deep immutability.
 */
export function copyValue<Value>(value: Value, limits: QueryValueLimits = {}): Value {
	const checked = bounds(limits);
	const encoded = encodeValue(value, checked);
	return convert(JSON.parse(encoded.slice(prefix.length)), checked, true) as Value;
}

/**
 * Hold one checked operand privately. Every read of a structured value receives
 * a fresh copy, so even Date.prototype setters cannot mutate the retained value.
 * @internal
 */
export function ownedOperand(value: unknown, limits: QueryValueLimits): PropertyDescriptor {
	const saved = copyValue(value, limits);
	if (typeof saved === 'object' && saved !== null) return { enumerable: true, get: () => copyValue(saved, limits) };
	return { enumerable: true, value: saved };
}

/** Keep legacy scalar/comma spellings only when they preserve the whole value. */
export function encodeLegacyValue(value: unknown, limits: QueryValueLimits = {}, list = false): string {
	if (Array.isArray(value)) {
		if (list && value.length > 0 && value.every((entry) => typeof entry === 'string' && safeString(entry, true))) {
			return value.join(',');
		}
		return encodeValue(value, limits);
	}
	if (typeof value === 'string' && safeString(value, false)) return value;
	return encodeValue(value, limits);
}

/** Legacy null tokens and commas need explicit typed quoting. */
function safeString(value: string, list: boolean): boolean {
	return value.isWellFormed() && !isTagged(value) && value !== 'null' && value !== 'not_null' &&
		(!list || (value.length > 0 && value.trim() === value && !value.includes(',')));
}

/** Charge encoded bytes before parsing and after encoding; never guess from UTF-16 length. */
function assertBytes(value: string, limits: QueryValueLimits): void {
	const maximum = limits.maximumValueBytes ?? 65_536;
	if (value.length > maximum || new TextEncoder().encode(value).byteLength > maximum) {
		throw new TypeError('Encoded filter value is too long.');
	}
}

/**
 * Walk only ordinary own data properties. An active-path set rejects cycles;
 * shared subobjects are copied independently and charged on each occurrence.
 * The codec tags are internal wire structure and do not consume application depth.
 */
function convert(value: unknown, limits: Required<QueryValueLimits>, decode: boolean): unknown {
	const maximumLength = limits.maximumValueLength;
	const maximumDepth = limits.maximumValueDepth ?? 8;
	const maximumNodes = limits.maximumValueNodes ?? 1024;
	const active = new Set<object>();
	let nodes = 0;

	/** Charge work before visiting each application value or object key. */
	function charge(depth: number): void {
		if (++nodes > maximumNodes) throw new TypeError('Structured filter value has too many nodes.');
		if (depth > maximumDepth) throw new TypeError('Structured filter value is too deep.');
	}

	/** Read one dense array without evaluating index getters. */
	function slots(input: unknown[]): unknown[] {
		if (Object.getPrototypeOf(input) !== Array.prototype || input.length > maximumNodes) {
			throw new TypeError('Filter arrays must be bounded ordinary arrays.');
		}
		if (Reflect.ownKeys(input).length !== input.length + 1) {
			throw new TypeError('Filter arrays cannot carry extra keys.');
		}
		const output: unknown[] = [];
		for (let index = 0; index < input.length; index++) {
			const property = Object.getOwnPropertyDescriptor(input, String(index));
			if (property === undefined || !('value' in property)) {
				throw new TypeError('Filter arrays require own data slots.');
			}
			output.push(property.value);
		}
		return output;
	}

	/** Read a plain record without traversing prototypes or invoking getters. */
	function entries(input: object): [string, unknown][] {
		const prototype = Object.getPrototypeOf(input);
		if (prototype !== null && prototype !== Object.prototype) {
			throw new TypeError('Filter objects must be plain records.');
		}
		const keys = Reflect.ownKeys(input);
		if (keys.length > maximumNodes) throw new TypeError('Filter object has too many keys.');
		return keys.map((key) => {
			const property = Object.getOwnPropertyDescriptor(input, key)!;
			if (typeof key !== 'string' || !property.enumerable || !('value' in property)) {
				throw new TypeError('Filter objects require enumerable string data properties.');
			}
			if (key.length > maximumLength) throw new TypeError('Filter object key is too long.');
			return [key, property.value];
		});
	}

	/** Convert one application node after its enclosing container was admitted. */
	function visit(input: unknown, depth: number): unknown {
		charge(depth);
		if (input === null || typeof input === 'boolean') return input;
		if (typeof input === 'string') {
			if (input.length > maximumLength) throw new TypeError('Filter text is too long.');
			return input;
		}
		if (typeof input === 'number' && Number.isFinite(input)) {
			if (!decode && Object.is(input, -0)) return { $number: '-0' };
			return input;
		}
		if (!decode && typeof input === 'bigint') {
			const text = String(input);
			if (text.length > maximumLength) throw new TypeError('Filter integer text is too long.');
			return { $bigint: text };
		}
		if (!decode && input instanceof Date) {
			if (!Number.isFinite(Date.prototype.getTime.call(input))) throw new TypeError('Filter date is invalid.');
			return { $date: Date.prototype.toISOString.call(input) };
		}
		if (typeof input !== 'object' || input === null || active.has(input)) {
			throw new TypeError('Filter values must be acyclic finite data values.');
		}
		active.add(input);
		try {
			if (Array.isArray(input)) return Object.freeze(slots(input).map((entry) => visit(entry, depth + 1)));
			const properties = entries(input);
			if (!decode) {
				return {
					$object: properties.sort(([a], [b]) => {
						if (a < b) return -1;
						return a > b ? 1 : 0;
					}).map(([key, entry]) => {
						charge(depth);
						return [key, visit(entry, depth + 1)];
					}),
				};
			}
			if (properties.length !== 1) throw new TypeError('Malformed typed filter value.');
			const [tag, payload] = properties[0]!;
			if (tag === '$number' && payload === '-0') return -0;
			if (
				tag === '$bigint' && typeof payload === 'string' && payload.length <= maximumLength &&
				/^-?(?:0|[1-9]\d*)$/.test(payload)
			) {
				return BigInt(payload);
			}
			if (tag === '$date' && typeof payload === 'string') {
				const date = new Date(payload);
				if (Number.isFinite(date.getTime()) && date.toISOString() === payload) return Object.freeze(date);
			}
			if (tag === '$object' && Array.isArray(payload)) {
				const output: Record<string, unknown> = {};
				for (const entry of slots(payload)) {
					charge(depth);
					if (!Array.isArray(entry) || entry.length !== 2) throw new TypeError('Malformed object field.');
					const pair = slots(entry);
					const key = pair[0];
					if (typeof key !== 'string' || key.length > maximumLength || Object.hasOwn(output, key)) {
						throw new TypeError('Invalid or duplicate filter object key.');
					}
					Object.defineProperty(output, key, { value: visit(pair[1], depth + 1), enumerable: true });
				}
				return Object.freeze(output);
			}
			throw new TypeError('Malformed typed filter value.');
		} finally {
			active.delete(input);
		}
	}
	return visit(value, 1);
}

/** Validate standalone budgets as well as budgets carried by a query policy. */
function bounds(input: QueryValueLimits): Required<QueryValueLimits> {
	const result = {
		maximumValueLength: input.maximumValueLength ?? 4096,
		maximumValueDepth: input.maximumValueDepth ?? 8,
		maximumValueNodes: input.maximumValueNodes ?? 1024,
		maximumValueBytes: input.maximumValueBytes ?? 65_536,
	};
	for (const [name, value] of Object.entries(result)) {
		if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${name} must be a positive safe integer.`);
	}
	return result;
}
