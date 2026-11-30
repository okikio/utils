/**
 * Records of the Hono inventory: source spans, scope decisions, manifest entries, executable links, reviews and
 * registration sites. `inventory.ts` writes them into `tests/fixtures/hono/upstream/inventory.json`.
 *
 * @module
 */

/** Preserve exact text together with source offsets and one-based lines. */
export interface SpanType {
	readonly start: number;
	readonly end: number;
	readonly line: number;
	readonly endLine: number;
	readonly text: string;
}

/** A scope decision states an applicable target or the concrete missing API. */
export interface ScopeType {
	readonly category: string;
	readonly target: string;
	readonly reason: string;
}

/** A manifest entry owns bytes independently of AST interpretation. */
export interface SourceType {
	readonly path: string;
	readonly preserved: string;
	readonly bytes: number;
	readonly sha256: string;
	readonly scope: ScopeType;
}

/** An executable mapping is a stated contract selection, not an execution receipt. */
export interface LinkType extends Readonly<Record<string, unknown>> {
	readonly upstreamPath: string;
	readonly registrationLine: number;
	readonly localFile: string;
	readonly behavior: string;
	readonly disposition: string;
}

/** Reviewed applicability decisions retain source provenance without pretending to be executable links. */
export interface ReviewType extends Readonly<Record<string, unknown>> {
	readonly upstreamPath: string;
	readonly registrationLine: number;
	readonly behavior: string;
	readonly disposition: string;
}

/** Counts describe syntax sites only; callbacks and tables can produce many runtime tests. */
export interface RegistrationType {
	readonly id: string;
	readonly kind: 'suite' | 'test';
	readonly callee: string;
	readonly title: SpanType | null;
	readonly titleKind: 'literal' | 'computed' | 'missing';
	readonly site: SpanType;
	readonly body: SpanType | null;
	readonly ancestors: readonly string[];
	readonly dynamicContexts: readonly SpanType[];
	readonly each: readonly SpanType[];
	readonly assertions: readonly SpanType[];
	readonly inputs: readonly SpanType[];
}
