/**
 * The one parser of scope paths. A scope such as `acme/sales/emea` names a tenant and every level above it: `acme`,
 * `acme/sales` and `acme/sales/emea` are each a node of the fairness tree. The workflow client and the PostgreSQL store
 * both use this module, so they accept and reject the same values.
 *
 * | Rule | Value |
 * | --- | --- |
 * | Segments | 1 to 8, joined by `/` |
 * | Segment | 1 to 64 characters; no `/`; no control characters; not `.` or `..`; no leading or trailing space |
 * | Whole scope | At most 256 characters |
 *
 * ```ts
 * import { parseScope } from '@okikio/scheduler/fair';
 * parseScope('acme/sales'); // ['acme', 'sales']
 * parseScope('acme//sales'); // throws ScopeError
 * ```
 * @module
 */
import type { PathType } from './types.ts';

/** Most segments in one scope. */
export const MaximumSegments = 8;
/** Most characters in one segment. */
export const MaximumSegment = 64;
/** Most characters in a whole scope, as the `runs.scope` column allows. */
export const MaximumScope = 256;

/** The scope rule a value breaks. */
export type ScopeRuleType = 'length' | 'depth' | 'empty' | 'segment-length' | 'dot' | 'control' | 'space' | 'slash';

/** A scope or segment that breaks a rule. `reason` names the rule. */
export class ScopeError extends TypeError {
	/** Always `ScopeError`. */
	override readonly name = 'ScopeError';
	/** The rejected value. */
	readonly value: string;
	/** Which rule it breaks. */
	readonly reason: ScopeRuleType;
	/** Describe `value` and the rule it breaks. */
	constructor(value: string, reason: ScopeRuleType) {
		super(`Invalid scope (${reason}): ${JSON.stringify(value.slice(0, 80))}`);
		this.value = value;
		this.reason = reason;
	}
}

// deno-lint-ignore no-control-regex -- rejecting control characters is the point
const Control = /[\u0000-\u001f\u007f-\u009f]/u;

/** Throw `ScopeError` unless `segment` is one valid scope segment. */
export function assertSegment(segment: string): void {
	if (segment.length === 0) throw new ScopeError(segment, 'empty');
	if (segment.length > MaximumSegment) throw new ScopeError(segment, 'segment-length');
	if (segment.includes('/')) throw new ScopeError(segment, 'slash');
	if (segment === '.' || segment === '..') throw new ScopeError(segment, 'dot');
	if (Control.test(segment)) throw new ScopeError(segment, 'control');
	if (segment.trim() !== segment) throw new ScopeError(segment, 'space');
}

/** Throw `ScopeError` unless `path` is a valid scope path. Returns a frozen copy. */
export function assertPath(path: PathType): PathType {
	if (path.length === 0) throw new ScopeError('', 'empty');
	if (path.length > MaximumSegments) throw new ScopeError(path.join('/'), 'depth');
	for (const segment of path) assertSegment(segment);
	const joined = path.join('/');
	if (joined.length > MaximumScope) throw new ScopeError(joined, 'length');
	return Object.freeze([...path]);
}

/** Split a scope on `/` and check every rule. Throws `ScopeError`. */
export function parseScope(scope: string): PathType {
	if (scope.length > MaximumScope) throw new ScopeError(scope, 'length');
	return assertPath(scope.split('/'));
}

/** Join a path back into a scope. The inverse of `parseScope()` for valid paths. */
export function formatScope(path: PathType): string {
	return assertPath(path).join('/');
}

/** Whether `scope` is valid, without throwing. */
export function isScope(scope: string): boolean {
	try {
		parseScope(scope);
		return true;
	} catch (error) {
		if (error instanceof ScopeError) return false;
		throw error;
	}
}

/**
 * Read a stored scope that predates these rules. A valid value keeps its meaning. Any other value becomes one segment
 * with `%`, `/`, control characters and edge spaces percent-encoded, so `a//b` reads as `a%2F%2Fb`. A value that is still
 * too long, or that is `.` or `..`, throws `ScopeError`: there is no one-segment form of it.
 */
export function escapeScope(scope: string): PathType {
	if (isScope(scope)) return parseScope(scope);
	const encoded = scope.replace(
		// deno-lint-ignore no-control-regex -- control characters are encoded, not kept
		/[%/\u0000-\u001f\u007f-\u009f]|^ +| +$/gu,
		(match) =>
			[...new TextEncoder().encode(match)].map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join(
				'',
			),
	);
	return assertPath([encoded === '' ? '%' : encoded]);
}

/** Whether `prefix` is `path` or one of its ancestors. */
export function within(path: PathType, prefix: PathType): boolean {
	return prefix.length <= path.length && prefix.every((segment, index) => path[index] === segment);
}
