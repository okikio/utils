/**
 * Turn an unexpected error into bounded diagnostic data. This avoids retaining
 * the live object or invoking application getters just to describe a failure.
 * Ordinary JSON.stringify(Error) often loses the message.
 *
 * Use encode() for a worker fault frame or structured event. Use message() for
 * a bounded display string. Depth, entry, and string limits control how much
 * data is visited and retained. Accessor properties become markers instead of running.
 *
 * Native inherited error names remain available. Stack inclusion defaults to true;
 * disable it when needed. Custom stack formatting is excluded. Applications must
 * still remove sensitive information from diagnostic data.
 *
 * @example
 * ```ts
 * import * as fault from '@okikio/result/fault';
 * const error = new TypeError('Provider returned an invalid value.');
 * console.log(JSON.stringify(fault.encode(error, { includeStack: false })));
 * ```
 *
 * @module
 */
import * as record from '@okikio/collection/record';

import type { FaultValue, Options } from './types.ts';

/** Trusted engine accessor used only after excluding custom stack formatting. */
const nativeStackGetter = Object.getOwnPropertyDescriptor(new Error(), 'stack')?.get;
// DOMException keeps name and message behind native prototype getters, not own fields.
// Retain those exact getters so a replaced accessor on one instance is never invoked.
const NativeDOMException = typeof DOMException === 'undefined' ? undefined : DOMException;
const nativeExceptionGetters = NativeDOMException === undefined ? undefined : {
	name: Object.getOwnPropertyDescriptor(NativeDOMException.prototype, 'name')?.get,
	message: Object.getOwnPropertyDescriptor(NativeDOMException.prototype, 'message')?.get,
};

/** Normalized internal limits used by one fault projection. @internal */
interface Limits {
	readonly maximumDepth: number;
	readonly maximumEntries: number;
	readonly maximumStringLength: number;
	readonly includeStack: boolean;
}

/** Convert arbitrary runtime fault data to a bounded JSON-safe diagnostic value. */
export function encode(value: unknown, options: Options = {}): FaultValue {
	const limits = normalize(options);
	return visit(value, 0, new WeakSet<object>(), limits);
}

/** Return one bounded human-readable message without invoking caller-defined object coercion. */
export function message(value: unknown, options: Options = {}): string {
	const limits = normalize(options, false);
	const diagnostic = visit(value, 0, new WeakSet<object>(), limits);
	if (typeof diagnostic === 'string') return text(diagnostic, limits.maximumStringLength);
	if (isRecord(diagnostic)) {
		const candidate = diagnostic.message;
		if (typeof candidate === 'string' && candidate.length > 0) return text(candidate, limits.maximumStringLength);
		const name = diagnostic.name;
		if (typeof name === 'string' && name.length > 0) return text(name, limits.maximumStringLength);
	}
	const serialized = JSON.stringify(diagnostic);
	return text(serialized ?? '[unknown]', limits.maximumStringLength);
}

/** Return whether a projected diagnostic value is a record rather than an array or primitive. */
export function isRecord(value: FaultValue): value is import('./types.ts').FaultRecord {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Normalize caller limits once before recursive projection begins. @internal */
function normalize(options: Options, includeStackOverride?: boolean): Limits {
	record.assert(options, 'fault options');
	if (options.includeStack !== undefined && typeof options.includeStack !== 'boolean') {
		throw new TypeError('includeStack must be a boolean.');
	}
	return {
		maximumDepth: nonNegative(options.maximumDepth ?? 6, 'maximumDepth'),
		maximumEntries: nonNegative(options.maximumEntries ?? 32, 'maximumEntries'),
		maximumStringLength: nonNegative(options.maximumStringLength ?? 4096, 'maximumStringLength'),
		includeStack: includeStackOverride ?? options.includeStack ?? true,
	};
}

/** Reject invalid limits before they can control recursive work. @internal */
function nonNegative(value: number, name: string): number {
	if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${name} must be a non-negative safe integer.`);
	return value;
}

/** Project one value without allowing cycles, accessors, or custom objects to execute behavior. @internal */
function visit(value: unknown, depth: number, path: WeakSet<object>, limits: Limits): FaultValue {
	if (value === null || typeof value === 'boolean') return value;
	if (typeof value === 'string') return text(value, limits.maximumStringLength);
	if (typeof value === 'number') return Number.isFinite(value) ? value : marker(String(value));
	if (typeof value === 'bigint') return text(`${value}n`, limits.maximumStringLength);
	if (value === undefined) return marker('undefined');
	if (typeof value === 'symbol') return marker('symbol');
	if (typeof value === 'function') return marker('function');
	if (typeof value !== 'object') return marker('unknown');
	if (depth >= limits.maximumDepth) return marker('maximum-depth');
	if (path.has(value)) return marker('circular');

	path.add(value);
	try {
		if (value instanceof Error) return errorValue(value, depth, path, limits);
		if (Array.isArray(value)) return arrayValue(value, depth, path, limits);
		return recordValue(value, depth, path, limits);
	} catch {
		return marker('uninspectable');
	} finally {
		// Track only the current ancestry: a repeated sibling reference is data, not a cycle.
		path.delete(value);
	}
}

/**
 * Project one Error without executing its properties. Standard aggregate and
 * suppressed failures keep their children in non-enumerable own fields, so
 * those fields participate in the same bounded traversal as custom diagnostics.
 * Inherited fields stay excluded and accessor-backed children become markers.
 * @internal
 */
function errorValue(value: Error, depth: number, path: WeakSet<object>, limits: Limits): FaultValue {
	const descriptors = Object.getOwnPropertyDescriptors(value);
	const output: Record<string, FaultValue> = Object.create(null);
	const native = domExceptionFields(value);
	output.name = text(native?.name ?? errorName(value), limits.maximumStringLength);
	output.message = text(stringDescriptor(descriptors.message) ?? native?.message ?? '', limits.maximumStringLength);
	if (limits.includeStack) {
		const stack = stringDescriptor(descriptors.stack) ?? nativeStack(value, descriptors);
		if (stack !== undefined) output.stack = text(stack, limits.maximumStringLength);
	}
	const cause = dataDescriptor(descriptors.cause);
	if (cause.found) output.cause = visit(cause.value, depth + 1, path, limits);

	const keys = Object.keys(descriptors).filter((key) =>
		!['name', 'message', 'stack', 'cause'].includes(key) &&
		(descriptors[key]?.enumerable || ['errors', 'error', 'suppressed'].includes(key))
	).sort();
	for (const key of keys.slice(0, limits.maximumEntries)) {
		const descriptor = descriptors[key];
		if (descriptor === undefined) continue;
		output[key] = 'value' in descriptor ? visit(descriptor.value, depth + 1, path, limits) : marker('accessor');
	}
	return Object.freeze(output);
}

/**
 * Read a native DOMException's name and message through the runtime's own getters.
 * Timeouts and cancellations (`TimeoutError`, `AbortError`) are DOMExceptions, so
 * without this they would encode as an unnamed `Error` with an empty message.
 * @internal
 */
function domExceptionFields(value: Error): Readonly<{ name: string; message: string }> | undefined {
	if (NativeDOMException === undefined || !(value instanceof NativeDOMException)) return undefined;
	const name = nativeExceptionGetters?.name, message = nativeExceptionGetters?.message;
	if (!name || !message) return undefined;
	try {
		const nativeName: unknown = Reflect.apply(name, value, []);
		const nativeMessage: unknown = Reflect.apply(message, value, []);
		if (typeof nativeName === 'string' && typeof nativeMessage === 'string') {
			return { name: nativeName, message: nativeMessage };
		}
	} catch {
		// Proxies or objects without the runtime's internal exception data are not native diagnostics.
	}
	return undefined;
}

/** Preserve inherited native Error names without evaluating overridden getters. @internal */
function errorName(value: Error): string {
	for (let current: object | null = value; current !== null; current = Object.getPrototypeOf(current)) {
		const descriptor = Object.getOwnPropertyDescriptor(current, 'name');
		if (descriptor !== undefined) return stringDescriptor(descriptor) ?? 'Error';
	}
	return 'Error';
}

/** Read only the runtime's own lazy stack, with custom formatting hooks excluded. @internal */
function nativeStack(value: Error, descriptors: PropertyDescriptorMap): string | undefined {
	if (!nativeStackGetter || descriptors.stack?.get !== nativeStackGetter) return undefined;
	// Formatting a native stack can consult name/message and Error.prepareStackTrace.
	// Reject those customization points before asking the runtime to format it.
	if (Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace') !== undefined) return undefined;
	for (let current: object | null = value; current !== null; current = Object.getPrototypeOf(current)) {
		for (const name of ['name', 'message']) {
			const descriptor = Object.getOwnPropertyDescriptor(current, name);
			if (descriptor && (!('value' in descriptor) || typeof descriptor.value !== 'string')) return undefined;
		}
	}
	const stack: unknown = Reflect.apply(nativeStackGetter, value, []);
	return typeof stack === 'string' ? stack : undefined;
}

/** Project an array through own element descriptors so accessors are never invoked. @internal */
function arrayValue(value: readonly unknown[], depth: number, path: WeakSet<object>, limits: Limits): FaultValue {
	const descriptors = Object.getOwnPropertyDescriptors(value);
	const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
	const rawLength =
		lengthDescriptor !== undefined && 'value' in lengthDescriptor && typeof lengthDescriptor.value === 'number'
			? lengthDescriptor.value
			: 0;
	const length = Number.isSafeInteger(rawLength) && rawLength > 0 ? rawLength : 0;
	const count = Math.min(length, limits.maximumEntries);
	const output: FaultValue[] = [];
	for (let index = 0; index < count; index++) {
		const descriptor = descriptors[String(index)];
		if (descriptor === undefined) output.push(marker('empty'));
		else if ('value' in descriptor) output.push(visit(descriptor.value, depth + 1, path, limits));
		else output.push(marker('accessor'));
	}
	return Object.freeze(output);
}

/** Project only ordinary object data properties; custom objects become a stable marker. @internal */
function recordValue(value: object, depth: number, path: WeakSet<object>, limits: Limits): FaultValue {
	const prototype = Object.getPrototypeOf(value);
	if (prototype !== Object.prototype && prototype !== null) return marker('object');
	const descriptors = Object.getOwnPropertyDescriptors(value);
	const output: Record<string, FaultValue> = Object.create(null);
	const keys = Object.keys(descriptors).sort();
	let accepted = 0;
	for (const key of keys) {
		if (accepted >= limits.maximumEntries) break;
		const descriptor = descriptors[key];
		if (descriptor === undefined || !descriptor.enumerable) continue;
		output[key] = 'value' in descriptor ? visit(descriptor.value, depth + 1, path, limits) : marker('accessor');
		accepted++;
	}
	return Object.freeze(output);
}

/** Return an own string data descriptor without invoking property access. @internal */
function stringDescriptor(descriptor: PropertyDescriptor | undefined): string | undefined {
	return descriptor !== undefined && 'value' in descriptor && typeof descriptor.value === 'string'
		? descriptor.value
		: undefined;
}

/** Return one own data descriptor as an explicit found/value pair. @internal */
function dataDescriptor(descriptor: PropertyDescriptor | undefined): Readonly<{ found: boolean; value?: unknown }> {
	return descriptor !== undefined && 'value' in descriptor
		? { found: true, value: descriptor.value }
		: { found: false };
}

/** Bound one diagnostic string without allowing one fault to dominate transport size. @internal */
function text(value: string, maximum: number): string {
	if (value.length <= maximum) return value;
	if (maximum === 0) return '';
	return `${value.slice(0, Math.max(0, maximum - 1))}…`;
}

/** Build a small stable diagnostic marker without inspecting the source value further. @internal */
function marker(name: string): string {
	return `[${name}]`;
}

export type { FaultArray, FaultRecord, FaultValue, Options } from './types.ts';
