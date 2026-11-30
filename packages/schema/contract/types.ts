/**
 * Types of `@okikio/schema/contract`.
 *
 * @module
 */
import type { Value as JsonValue } from '@okikio/collection/record/json';
import type { Reader } from '../validation.ts';
import type { RuleNameType } from './rules.ts';
import type { OpaqueKind } from '../marks.ts';

export type { RuleNameType, RuleType } from './rules.ts';
export type { OpaqueKind };

/**
 * How strict the export is.
 *
 * - `portable` (default): every rule must run in every language. A closure default, a refine, a transform, a guard,
 *   `unknown()` or a direction that cannot be projected fails the export.
 * - `typescript`: the contract is for TypeScript readers only. Opaque places are listed but do not fail the export.
 */
export type ProfileType = 'portable' | 'typescript';

/** A direction of a contract: what a reader accepts (`input`) and what it returns (`output`). */
export type DirectionType = 'input' | 'output';

/** One place that the profile does not allow, with a JSON pointer into the projected schema. */
export interface ProfileIssueType {
	/** `unsupported` when a direction cannot be projected at all; otherwise the opaque kind. */
	readonly kind: OpaqueKind | 'unsupported';
	/** Direction where the place was found. */
	readonly direction: DirectionType;
	/** JSON pointer into the projected schema, `''` for the root. */
	readonly path: string;
}

/** Size limits that every reader applies before it parses a value. */
export interface LimitsType {
	/** Maximum UTF-8 bytes of the encoded JSON text. */
	readonly bytes?: number;
	/** Maximum nesting depth. A primitive root has depth zero. */
	readonly depth?: number;
	/** Maximum primitive and container nodes. */
	readonly nodes?: number;
}

/** A value that every reader must accept. `output` is the value it must return; absent means the input unchanged. */
export interface AcceptType {
	/** Short unique name of the case. */
	readonly name: string;
	/** Wire input. */
	readonly input: JsonValue;
	/** Expected output after defaults. */
	readonly output?: JsonValue;
}

/** A value that every reader must reject. */
export interface RejectType {
	/** Short unique name of the case. */
	readonly name: string;
	/** Wire input. */
	readonly input: JsonValue;
}

/** Shared cases of one contract. */
export interface FixturesType {
	/** Values every reader accepts. */
	readonly accept?: readonly AcceptType[];
	/** Values every reader rejects. */
	readonly reject?: readonly RejectType[];
}

/** Options of `define()`. */
export interface ContractOptionsType {
	/** Folder of the contract in a bundle, for example `capability/effect`. Defaults to the first id segment. */
	readonly area?: string;
	/** One-line description for generated code and docs. */
	readonly description?: string;
	/** Export strictness. @default 'portable' */
	readonly profile?: ProfileType;
	/** Unknown object fields: `preserve` keeps them (stored and wire data), `exact` rejects them. @default 'preserve' */
	readonly read?: 'preserve' | 'exact';
	/** Writers always write only declared fields. The only value is `exact`. @default 'exact' */
	readonly write?: 'exact';
	/** Size limits. */
	readonly limits?: LimitsType;
	/** Shared cases. */
	readonly fixtures?: FixturesType;
}

/** The portable document of one contract: what a bundle stores and a generator reads. */
export interface ContractDocumentType {
	/** Stable id, for example `capability.effect.meter.reading`. */
	readonly id: string;
	/** Major version. A breaking change increments it. */
	readonly version: number;
	/** Folder in a bundle. */
	readonly area: string;
	/** One-line description. */
	readonly description?: string;
	/** Export strictness. */
	readonly profile: ProfileType;
	/** Unknown field policy of readers. */
	readonly read: 'preserve' | 'exact';
	/** Writer policy. */
	readonly write: 'exact';
	/** JSON Schema (draft 2020-12) of each direction, with contract markers. */
	readonly directions: Readonly<Record<DirectionType, Readonly<Record<string, unknown>>>>;
	/** Names of the rules used anywhere in the directions. */
	readonly rules: readonly RuleNameType[];
	/** Size limits. */
	readonly limits: LimitsType;
	/** Shared cases. */
	readonly fixtures: Required<FixturesType>;
	/** Opaque places that the `typescript` profile allowed. Empty for a portable contract. */
	readonly opaque: readonly ProfileIssueType[];
}

/** A defined contract. */
export interface ContractType<Output = unknown, Input = unknown> {
	/** Stable id. */
	readonly id: string;
	/** Major version. */
	readonly version: number;
	/** Folder in a bundle. */
	readonly area: string;
	/** Export strictness. */
	readonly profile: ProfileType;
	/** The TypeScript reader. */
	readonly schema: Reader<Output, Input>;
	/** Places the profile does not allow. Empty means the contract can be exported. */
	issues(): readonly ProfileIssueType[];
	/**
	 * The portable document.
	 *
	 * @throws {ContractError} When the profile does not allow an opaque place, or a fixture fails the TypeScript reader.
	 */
	document(): ContractDocumentType;
}
