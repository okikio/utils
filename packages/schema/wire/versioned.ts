/**
 * Versioned contracts: read every published revision, migrate it to the latest, and write only the latest.
 *
 * A stored record has a `revision` field. A record without it is revision 1. `parse()` reads the record with the schema
 * of its revision, then runs each `up` step to the latest revision. A record from a newer writer, with a revision this
 * reader does not know, is read with the latest schema and its unknown fields kept, unless `forward` is `'reject'`.
 *
 * Change rules:
 *
 * | Change | Rule |
 * | --- | --- |
 * | Add an optional field | Same revision |
 * | Add a required field | New revision, with an `up` step that fills it |
 * | Remove a field | Deprecate it first: read, not written. Remove it after one release |
 * | Rename a field | Write both names for one release, read either, then write only the new name |
 * | Change a type | Use a new field name. Never change the meaning of a name |
 *
 * @module
 */
import * as recordCore from '@okikio/collection/record';
import type { Value as JsonValue } from '@okikio/collection/record/json';
import type { StandardJSONSchemaV1 } from '@standard-schema/spec';
import { object as strict } from '../author.ts';
import { objectDefinitions } from '../shapes.ts';
import type { Shape } from '../shapes.ts';
import { jsonSchema } from '../validation.ts';
import type { Reader } from '../validation.ts';
import type { Output } from '../types.ts';
import { deprecation } from './deprecated.ts';

/** One revision of a contract and how to reach it from the previous revision. */
export interface RevisionType<Prev, Next> {
	/** Revision number. Revisions are 1, 2, 3 and so on, with no gap. */
	readonly revision: number;
	/** Schema of this revision, without the `revision` field. */
	readonly schema: Reader<Next, unknown>;
	/** Pure migration from the previous revision's output. Absent for revision 1. */
	readonly up?: (previous: Prev) => Next;
}

/** Output of the latest revision of a list of revisions. */
export type LatestOutputType<Revisions extends readonly RevisionType<never, unknown>[]> = Revisions extends
	readonly [...unknown[], infer Last extends RevisionType<never, unknown>] ? Output<Last['schema']>
	: Output<Revisions[number]['schema']>;

/** A versioned contract. */
export interface VersionedType<Revisions extends readonly RevisionType<never, unknown>[]> {
	/** Stable contract identity. */
	readonly id: string;
	/** Latest revision number. */
	readonly latest: number;
	/** Read a record of any known revision and migrate it to the latest. */
	parse(input: unknown): LatestOutputType<Revisions>;
	/** Write the latest revision with its `revision` field, only declared fields, and no deprecated field. */
	encode(value: LatestOutputType<Revisions>): JsonValue;
	/** JSON Schema of each revision, for export. */
	jsonSchema(): readonly { readonly revision: number; readonly schema: Record<string, unknown> }[];
}

/** Options of a versioned contract. */
export interface VersionedOptionsType {
	/**
	 * `'read'` (default): read a newer revision with the latest schema, keeping unknown fields.
	 * `'reject'`: throw `RevisionError` on a newer revision.
	 */
	readonly forward?: 'read' | 'reject';
}

/** A record's revision is not one this contract can read. */
export class RevisionError extends TypeError {
	/** Contract identity. */
	readonly contract: string;
	/** Revision found in the record. */
	readonly revision: unknown;

	/** Describe the contract and the revision it cannot read. */
	constructor(contract: string, revision: unknown, message?: string) {
		super(message ?? `Contract ${contract} cannot read revision ${JSON.stringify(revision)}.`);
		this.name = 'RevisionError';
		this.contract = contract;
		this.revision = revision;
	}
}

/**
 * Define a versioned contract.
 *
 * @throws {TypeError} When revisions do not run 1, 2, 3 with no gap, or a revision after 1 has no `up` step.
 */
export function versioned<const Revisions extends readonly RevisionType<never, unknown>[]>(
	id: string,
	entries: Revisions,
	options: VersionedOptionsType = {},
): VersionedType<Revisions> {
	if (typeof id !== 'string' || id.length === 0) throw new TypeError('A versioned contract needs an id.');
	// Own the sequence and each step. A retained entry must never change the migration or the schema
	// that describes an already compiled reader. The readers and functions themselves keep their identity.
	const revisions = Array.from(entries, ({ revision, schema, up }) => ({ revision, schema, up }));
	if (revisions.length === 0) throw new TypeError(`Contract ${id} needs at least one revision.`);
	for (const [index, entry] of revisions.entries()) {
		if (entry.revision !== index + 1) throw new TypeError(`Contract ${id} revisions must be 1 to n in order.`);
		if (typeof entry.schema?.parse !== 'function') throw new TypeError(`Contract ${id} revision needs a schema.`);
		if (index > 0 && typeof entry.up !== 'function') {
			throw new TypeError(`Contract ${id} revision ${entry.revision} needs an up step.`);
		}
	}
	const forward = options.forward ?? 'read';
	if (forward !== 'read' && forward !== 'reject') throw new TypeError('Versioned forward must be read or reject.');
	const latest = revisions.length;
	const last = revisions[latest - 1]!;
	const fields: Shape | undefined = objectDefinitions.get(last.schema)?.fields;
	// Every revision reads tolerantly, so a writer that added an optional field in the same revision never breaks it.
	const readers = revisions.map((entry) => tolerantOf(entry.schema));
	const tolerant = readers[latest - 1]!;

	function parse(input: unknown): LatestOutputType<Revisions> {
		if (!recordCore.is(input)) throw new TypeError(`Contract ${id} expects an object.`);
		const { revision = 1, ...body } = input as Record<string, unknown>;
		if (!Number.isSafeInteger(revision) || (revision as number) < 1) throw new RevisionError(id, revision);
		if ((revision as number) > latest) {
			if (forward === 'reject') throw new RevisionError(id, revision);
			return rename(tolerant.parse(body)) as LatestOutputType<Revisions>;
		}
		let value: unknown = readers[(revision as number) - 1]!.parse(body);
		for (let index = revision as number; index < latest; index++) {
			value = readers[index]!.parse((revisions[index]!.up as (previous: unknown) => unknown)(value));
		}
		return rename(value) as LatestOutputType<Revisions>;
	}

	/** Copy each deprecated field with `use` to its replacement when the replacement is absent. */
	function rename(value: unknown): unknown {
		if (fields === undefined || !recordCore.is(value)) return value;
		const output: Record<string, unknown> = { ...value };
		for (const [name, reader] of Object.entries(fields)) {
			const use = deprecation(reader)?.use;
			if (use !== undefined && output[name] !== undefined && output[use] === undefined) output[use] = output[name];
		}
		return output;
	}

	function encode(value: LatestOutputType<Revisions>): JsonValue {
		const checked = tolerant.parse(value);
		if (fields === undefined) {
			if (!recordCore.is(checked)) return checked as JsonValue;
			return { ...(checked as Record<string, JsonValue>), revision: latest };
		}
		const output: Record<string, JsonValue> = {};
		for (const [name, reader] of Object.entries(fields)) {
			const info = deprecation(reader);
			const field = (checked as Record<string, unknown>)[name];
			if (field === undefined || (info !== undefined && info.write !== true)) continue;
			output[name] = field as JsonValue;
		}
		output.revision = latest;
		return output;
	}

	return Object.freeze({
		id,
		latest,
		parse,
		encode,
		jsonSchema() {
			const options: StandardJSONSchemaV1.Options = { target: 'draft-2020-12' };
			return Object.freeze(
				revisions.map((entry) =>
					Object.freeze({ revision: entry.revision, schema: jsonSchema(entry.schema, 'output', options) })
				),
			);
		},
	});
}

/** Return a reader that keeps unknown keys: the same fields in preserve mode for an object, else the reader itself. */
function tolerantOf(definition: Reader<unknown, unknown>): Reader<unknown, unknown> {
	const retained = objectDefinitions.get(definition);
	if (retained === undefined || retained.unknownKeys === 'preserve') return definition;
	return strict(retained.fields, { unknownKeys: 'preserve' });
}
