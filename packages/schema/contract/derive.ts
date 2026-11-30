/**
 * Derived cases: what a newer writer sends, built from each accepted case.
 *
 * A newer writer can add an object field or an open enum value before every reader knows it. Each reader must keep
 * both. `derive()` builds these cases from the accepted cases of a contract, so no author has to write them by hand:
 *
 * - **field**: each object that keeps unknown fields gets the field `newerWriterField` with a nested value. The reader
 *   must return it unchanged.
 * - **enum**: each open enum value (`x-enum`) becomes `newer-writer-value`. The reader must return it unchanged.
 *
 * @module
 */
import type { Value as JsonValue } from '@okikio/collection/record/json';
import type { AcceptType, ContractDocumentType } from './types.ts';

/** Name of the unknown field that a derived case adds. */
export const FIELD = 'newerWriterField';
/** Value of the unknown field that a derived case adds. */
export const FIELD_VALUE: JsonValue = Object.freeze({ added: 'by a newer writer', items: Object.freeze([1, 'two']) });
/** Value that replaces an open enum value in a derived case. */
export const ENUM_VALUE = 'newer-writer-value';

type Node = Readonly<Record<string, unknown>>;

/** Return true for a plain JSON object. */
function isObject(value: unknown): value is Record<string, JsonValue> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Return the subschema of an object property, or undefined. */
function property(node: Node | undefined, key: string): Node | undefined {
	const properties = node?.properties as Record<string, Node> | undefined;
	return properties?.[key];
}

/** Return the subschema that matches a value: the node itself, or the first `anyOf` branch with the same type. */
function resolve(node: Node | undefined, value: unknown): Node | undefined {
	const branches = node?.anyOf as Node[] | undefined;
	if (branches === undefined) return node;
	const type = value === null
		? 'null'
		: Array.isArray(value)
		? 'array'
		: typeof value === 'object'
		? 'object'
		: typeof value;
	return branches.find((branch) => branch.type === type || (type === 'number' && branch.type === 'integer')) ?? node;
}

/** Add the unknown field to every object that keeps unknown fields, in input and output together. */
function addField(node: Node | undefined, input: JsonValue, output: JsonValue): [JsonValue, JsonValue] {
	const schema = resolve(node, input);
	if (isObject(input) && isObject(output)) {
		const nextInput: Record<string, JsonValue> = {};
		const nextOutput: Record<string, JsonValue> = { ...output };
		for (const [key, value] of Object.entries(input)) {
			const [inner, outer] = addField(property(schema, key), value, output[key] ?? value);
			nextInput[key] = inner;
			if (key in output) nextOutput[key] = outer;
		}
		// A record (`additionalProperties` is a schema) types every extra field, so it gets no unknown field.
		const open = schema?.additionalProperties === undefined || schema.additionalProperties === true;
		if (schema?.type === 'object' && open && !(FIELD in input)) {
			nextInput[FIELD] = FIELD_VALUE;
			nextOutput[FIELD] = FIELD_VALUE;
		}
		return [nextInput, nextOutput];
	}
	if (Array.isArray(input) && Array.isArray(output) && input.length === output.length) {
		const items = schema?.items as Node | undefined;
		const pairs = input.map((value, index) => addField(items, value, output[index]!));
		return [pairs.map((pair) => pair[0]), pairs.map((pair) => pair[1])];
	}
	return [input, output];
}

/** Replace each open enum value with an unknown one; return undefined when the value has no open enum. */
function replaceEnum(node: Node | undefined, input: JsonValue, output: JsonValue): [JsonValue, JsonValue] | undefined {
	const schema = resolve(node, input);
	if (Array.isArray(schema?.['x-enum']) && typeof input === 'string') return [ENUM_VALUE, ENUM_VALUE];
	let changed = false;
	if (isObject(input) && isObject(output)) {
		const nextInput: Record<string, JsonValue> = { ...input };
		const nextOutput: Record<string, JsonValue> = { ...output };
		for (const [key, value] of Object.entries(input)) {
			const pair = replaceEnum(property(schema, key), value, output[key] ?? value);
			if (pair === undefined) continue;
			changed = true;
			nextInput[key] = pair[0];
			if (key in output) nextOutput[key] = pair[1];
		}
		return changed ? [nextInput, nextOutput] : undefined;
	}
	if (Array.isArray(input) && Array.isArray(output) && input.length === output.length) {
		const items = schema?.items as Node | undefined;
		const pairs = input.map((value, index) => replaceEnum(items, value, output[index]!));
		if (pairs.every((pair) => pair === undefined)) return undefined;
		return [
			pairs.map((pair, index) => pair?.[0] ?? input[index]!),
			pairs.map((pair, index) => pair?.[1] ?? output[index]!),
		];
	}
	return undefined;
}

/**
 * Build the newer-writer cases of a contract document.
 *
 * Only a contract that reads with `preserve` gets the field cases. Every contract with an open enum gets the enum cases.
 *
 * @example
 * ```ts
 * import * as wire from '@okikio/schema/wire';
 * import * as contract from '@okikio/schema/contract';
 * const Unit = contract.define('unit', 1, wire.object({ unit: contract.open(['byte']) }), {
 *   fixtures: { accept: [{ name: 'byte', input: { unit: 'byte' } }] },
 * });
 * contract.derive(Unit.document()).map((entry) => entry.name); // ['byte / newer field', 'byte / newer enum value']
 * ```
 */
export function derive(document: ContractDocumentType): readonly AcceptType[] {
	const derived: AcceptType[] = [];
	const input = document.directions.input as Node;
	for (const entry of document.fixtures.accept) {
		const output = entry.output ?? entry.input;
		if (document.read === 'preserve') {
			const [nextInput, nextOutput] = addField(input, entry.input, output);
			if (JSON.stringify(nextInput) !== JSON.stringify(entry.input)) {
				derived.push(Object.freeze({ name: `${entry.name} / newer field`, input: nextInput, output: nextOutput }));
			}
		}
		const pair = replaceEnum(input, entry.input, output);
		if (pair !== undefined) {
			derived.push(Object.freeze({ name: `${entry.name} / newer enum value`, input: pair[0], output: pair[1] }));
		}
	}
	return Object.freeze(derived);
}
