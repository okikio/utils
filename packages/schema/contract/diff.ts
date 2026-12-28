/**
 * Contract diff: classify each change between two documents of the same contract.
 *
 * | Class | Meaning |
 * | --- | --- |
 * | `additive` | Old readers and old writers keep working: an optional field, a looser input, a new open enum value |
 * | `deprecating` | A field is marked deprecated, or a deprecated field is removed |
 * | `breaking` | Some old reader or old writer can fail or read a different meaning |
 *
 * The input direction is what readers accept, so making it stricter breaks old writers. The output direction is what
 * readers return, so removing or loosening part of it breaks code that uses the value. When a rule is not clearly
 * looser or stricter, the change is `breaking`.
 *
 * A breaking change is allowed only with a new major version. `compatible` is true when there is no breaking change,
 * or when the version increased.
 *
 * @module
 */
import { canonical } from './canonical.ts';
import type { ContractDocumentType, DirectionType } from './types.ts';

/** Class of one change. */
export type ChangeKindType = 'additive' | 'deprecating' | 'breaking';

/** One change between two documents. */
export interface ChangeType {
	/** Class of the change. */
	readonly kind: ChangeKindType;
	/** Direction, or `contract` for a change outside the schemas. */
	readonly direction: DirectionType | 'contract';
	/** JSON pointer into the schema of the direction. */
	readonly path: string;
	/** What changed. */
	readonly message: string;
}

/** Result of {@link diff}. */
export interface DiffType {
	/** Every change found, in a stable order. */
	readonly changes: readonly ChangeType[];
	/** True when there is no breaking change, or when the version increased. */
	readonly compatible: boolean;
}

type Node = Readonly<Record<string, unknown>>;

/** Keywords whose any change is breaking, because no general rule says which value is looser. */
const EXACT = [
	'type',
	'format',
	'pattern',
	'minimum',
	'maximum',
	'exclusiveMinimum',
	'exclusiveMaximum',
	'minLength',
	'maxLength',
	'minItems',
	'maxItems',
	'multipleOf',
	'const',
	'x-rule',
] as const;

/** Return the same text for equal JSON values. */
function same(a: unknown, b: unknown): boolean {
	return canonical(a ?? null) === canonical(b ?? null);
}

/** Return a plain object or an empty one. */
function node(value: unknown): Node {
	if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Node;
	return {};
}

/** Escape one JSON pointer segment. */
function escape(segment: string): string {
	return segment.replaceAll('~', '~0').replaceAll('/', '~1');
}

/** Compare two schema nodes of one direction and add their changes. */
function compare(before: Node, after: Node, direction: DirectionType, path: string, changes: ChangeType[]): void {
	const add = (kind: ChangeKindType, message: string, at = path) =>
		changes.push(Object.freeze({ kind, direction, path: at, message }));
	const input = direction === 'input';
	for (const key of EXACT) {
		if (!same(before[key], after[key])) {
			const removedInputRule = input && key === 'x-rule' && after[key] === undefined;
			add(removedInputRule ? 'additive' : 'breaking', `${key} changed`);
		}
	}
	if (!same(before.default, after.default)) {
		add(before.default === undefined ? 'additive' : 'breaking', 'default changed');
	}
	if (before.deprecated !== true && after.deprecated === true) add('deprecating', 'field deprecated');

	// Closed enum: removing a value breaks old writers; adding one breaks readers of the output.
	const oldEnum = before.enum as unknown[] | undefined;
	const newEnum = after.enum as unknown[] | undefined;
	if (oldEnum !== undefined || newEnum !== undefined) {
		const removed = (oldEnum ?? []).filter((value) => !(newEnum ?? []).some((next) => same(value, next)));
		const added = (newEnum ?? []).filter((value) => !(oldEnum ?? []).some((old) => same(value, old)));
		if (newEnum === undefined || removed.length > 0) {
			const unrestrictedInput = input && newEnum === undefined;
			add(unrestrictedInput ? 'additive' : 'breaking', 'enum values removed');
		}
		if (oldEnum !== undefined && added.length > 0) add(input ? 'additive' : 'breaking', 'enum values added');
		if (oldEnum === undefined && newEnum !== undefined) add('breaking', 'enum added');
	}
	// Open enum: every reader keeps unknown values, so only a removal can matter.
	const oldOpen = before['x-enum'] as string[] | undefined;
	const newOpen = after['x-enum'] as string[] | undefined;
	if (oldOpen !== undefined && newOpen !== undefined) {
		if (oldOpen.some((value) => !newOpen.includes(value))) add('breaking', 'open enum values removed');
		if (newOpen.some((value) => !oldOpen.includes(value))) add('additive', 'open enum values added');
	}

	// Unknown fields: `false` rejects them. Allowing them is looser.
	const oldExtra = before.additionalProperties !== false;
	const newExtra = after.additionalProperties !== false;
	if (oldExtra && !newExtra) add('breaking', 'unknown fields now rejected');
	if (!oldExtra && newExtra) add(input ? 'additive' : 'breaking', 'unknown fields now allowed');

	const oldProperties = node(before.properties);
	const newProperties = node(after.properties);
	const oldRequired = new Set((before.required as string[] | undefined) ?? []);
	const newRequired = new Set((after.required as string[] | undefined) ?? []);
	for (const name of Object.keys(oldProperties).sort()) {
		const at = `${path}/properties/${escape(name)}`;
		if (!(name in newProperties)) {
			add(node(oldProperties[name]).deprecated === true ? 'deprecating' : 'breaking', 'field removed', at);
			continue;
		}
		compare(node(oldProperties[name]), node(newProperties[name]), direction, at, changes);
		if (!oldRequired.has(name) && newRequired.has(name)) add(input ? 'breaking' : 'additive', 'field now required', at);
		if (oldRequired.has(name) && !newRequired.has(name)) add(input ? 'additive' : 'breaking', 'field now optional', at);
	}
	for (const name of Object.keys(newProperties).sort()) {
		if (name in oldProperties) continue;
		const at = `${path}/properties/${escape(name)}`;
		const requiredInput = input && newRequired.has(name);
		add(requiredInput ? 'breaking' : 'additive', 'field added', at);
	}

	for (const key of ['items', 'additionalProperties', 'not'] as const) {
		const old = before[key];
		const next = after[key];
		if (typeof old === 'object' && old !== null && typeof next === 'object' && next !== null) {
			compare(node(old), node(next), direction, `${path}/${key}`, changes);
		}
	}
	for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems'] as const) {
		const old = (before[key] as unknown[] | undefined) ?? [];
		const next = (after[key] as unknown[] | undefined) ?? [];
		if (old.length !== next.length) {
			add('breaking', `${key} has ${next.length} entries, not ${old.length}`);
			continue;
		}
		old.forEach((entry, index) =>
			compare(node(entry), node(next[index]), direction, `${path}/${key}/${index}`, changes)
		);
	}
}

/**
 * Classify the changes from `before` to `after`.
 *
 * @example
 * ```ts
 * import * as contract from '@okikio/schema/contract';
 * declare const before: contract.ContractDocumentType;
 * declare const after: contract.ContractDocumentType;
 * const { compatible, changes } = contract.diff(before, after);
 * if (!compatible) console.error(changes.filter((change) => change.kind === 'breaking'));
 * ```
 *
 * @throws {TypeError} When the documents have different ids.
 */
export function diff(before: ContractDocumentType, after: ContractDocumentType): DiffType {
	if (before.id !== after.id) throw new TypeError(`Cannot diff ${before.id} with ${after.id}.`);
	const changes: ChangeType[] = [];
	const contract = (kind: ChangeKindType, message: string) =>
		changes.push(Object.freeze({ kind, direction: 'contract', path: '', message }));
	if (before.read !== after.read) {
		contract(after.read === 'preserve' ? 'additive' : 'breaking', `read changed to ${after.read}`);
	}
	for (const key of ['bytes', 'depth', 'nodes'] as const) {
		const old = before.limits[key];
		const next = after.limits[key];
		if (old === next) continue;
		const relaxed = next === undefined || (old !== undefined && next > old);
		contract(relaxed ? 'additive' : 'breaking', `limit ${key} changed`);
	}
	for (const direction of ['input', 'output'] as const) {
		compare(node(before.directions[direction]), node(after.directions[direction]), direction, '', changes);
	}
	const breaking = changes.some((change) => change.kind === 'breaking');
	return Object.freeze({ changes: Object.freeze(changes), compatible: !breaking || after.version > before.version });
}
