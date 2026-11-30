/**
 * Portable contracts: export a schema so that other languages read and write the same data.
 *
 * A JSON Schema document describes a shape, but not behavior: a refine, a transform or a closure default disappears
 * from it. A contract makes that loss visible and refuses it by default:
 *
 * - `define()` names a schema with an id and a major version, and adds limits and shared cases.
 * - The `portable` profile fails the export at each opaque place (a closure default, a refine, a transform, a guard,
 *   `unknown()`). Named rules (`instant()`, `safeInteger()`, `integer()`, `decimal()`, `length()`, `json()`, `open()`) replace those
 *   closures, with one implementation in each language.
 * - `document()` returns the portable form: the JSON Schema of each direction with `x-rule`, `x-enum` and `default`
 *   keywords, the rules used, the limits and the cases.
 *
 * - `bundle()` exports a set of contracts with SHA-256 digests of their canonical JSON; `verify()` checks a bundle read
 *   back from files. `derive()` adds the newer-writer cases, and `diff()` classifies changes as additive, deprecating
 *   or breaking.
 *
 * Readers keep unknown fields by default (`read: 'preserve'`); writers write only declared fields.
 *
 * @example
 * ```ts
 * import * as schema from '@okikio/schema';
 * import * as wire from '@okikio/schema/wire';
 * import * as contract from '@okikio/schema/contract';
 * const Policy = contract.define('session.policy', 1, wire.object({
 *   leaseMs: contract.safeInteger({ minimum: 1 }),
 *   maximumBorrows: schema.defaults(contract.safeInteger({ minimum: 1 }), 1),
 * }));
 * console.log(Policy.issues()); // []
 * ```
 *
 * @module
 */
export { ContractError, define } from './define.ts';
export { projection, scan, walk } from './profile.ts';
export type { ScanType } from './profile.ts';
export { canonical } from './canonical.ts';
export { bundle, digest, documentDigest, FORMAT, verify } from './bundle.ts';
export type { BundleOptionsType, BundleType, EntryType, GeneratorType, IndexType, SourceType } from './bundle.ts';
export { derive, ENUM_VALUE, FIELD, FIELD_VALUE } from './derive.ts';
export { cases, run } from './fixtures.ts';
export type { CaseResultType } from './fixtures.ts';
export { diff } from './diff.ts';
export type { ChangeKindType, ChangeType, DiffType } from './diff.ts';
export { check, decimal, instant, integer, json, length, names, open, safeInteger } from './rules.ts';
export type {
	AcceptType,
	ContractDocumentType,
	ContractOptionsType,
	ContractType,
	DirectionType,
	FixturesType,
	LimitsType,
	OpaqueKind,
	ProfileIssueType,
	ProfileType,
	RejectType,
	RuleNameType,
	RuleType,
} from './types.ts';
