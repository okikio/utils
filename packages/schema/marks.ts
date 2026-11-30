/**
 * Contract markers in JSON Schema projections.
 *
 * A projection describes the shape of a value. It cannot carry a closure, so a refine, a transform, a guard, an
 * `unknown()` value or a closure default disappears from a plain projection. A portable contract must see these
 * places, so a projection made with `libraryOptions: { contract: true }` adds a marker keyword at each one:
 *
 * | Keyword | Meaning |
 * | --- | --- |
 * | `x-opaque` | Behavior that only TypeScript can run (`refine`, `transform`, `guard`, `unknown`, `closure-default`) |
 * | `x-rule` | A named rule with one implementation in each language, for example `{ "name": "rfc3339-instant" }` |
 * | `x-enum` | The known values of an open enum; other strings stay readable |
 *
 * A plain projection (the default) does not add these keywords.
 *
 * @internal
 * @module
 */
import type { StandardJSONSchemaV1 } from '@standard-schema/spec';

/** Kinds of behavior that a JSON Schema document cannot carry. */
export type OpaqueKind = 'refine' | 'transform' | 'guard' | 'unknown' | 'closure-default';

/** Return true when a projection was asked for contract markers. */
export function marking(options: StandardJSONSchemaV1.Options): boolean {
	return (options.libraryOptions as { readonly contract?: unknown } | undefined)?.contract === true;
}

/** The marker of one opaque place. */
export function opaque(kind: OpaqueKind): Record<string, unknown> {
	return { 'x-opaque': kind };
}
