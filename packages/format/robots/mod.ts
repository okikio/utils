/**
 * Parse robots.txt once, then check many URLs against it.
 *
 * `parse()` keeps every directive with its line number and groups Allow and Disallow rules by
 * user agent. `match()` applies the most specific matching user-agent group and the longest
 * matching path pattern, with Allow winning a tie, and supports `*` and a terminal `$`.
 * Wildcards are matched with linear literal searches, so a hostile policy cannot make a
 * check backtrack for seconds the way an equivalent regular expression can.
 *
 * Fetching robots.txt, HTTP status handling, redirects and caching stay with the caller.
 * The matcher is tested against a local corpus; it is not claimed to match Google's
 * reference parser on every input.
 *
 * @example
 * ```ts
 * import * as robots from '@okikio/format/robots';
 * const rules = robots.parse([
 *   'User-agent: *',
 *   'Disallow: /private',
 *   'Allow: /private/public',
 *   'Sitemap: https://example.com/sitemap.xml',
 * ].join('\n'));
 * console.log(robots.match(rules, { userAgent: 'ExampleBot', url: 'https://example.com/private/a' }));
 * console.log(robots.match(rules, { userAgent: 'ExampleBot', url: 'https://example.com/private/public/a' }));
 * console.log(robots.getSitemapUrls(rules));
 * ```
 *
 * @module
 */
/** One parsed robots.txt directive with source line identity. */
export interface RobotsRecord {
	/** Lower-case field name, such as `user-agent` or `crawl-delay`. */
	readonly field: string;
	/** Trimmed value with any `#` comment removed. */
	readonly value: string;
	/** One-based source line number. */
	readonly line: number;
}

/** One user-agent policy group. */
export interface RobotsGroup {
	/** Lower-case user-agent tokens the group applies to; `*` matches every agent. */
	readonly userAgents: readonly string[];
	/** Allow and Disallow rules in source order. */
	readonly rules: readonly RobotsRule[];
}

/** One Allow or Disallow rule. */
export interface RobotsRule {
	/** Whether a match permits or forbids the path. */
	readonly kind: 'allow' | 'disallow';
	/** Path pattern; `*` matches any run of characters and a final `$` anchors the end. */
	readonly pattern: string;
	/** One-based source line number. */
	readonly line: number;
}

/** Parse-once robots.txt representation. */
export interface RobotsDocument {
	/** User-agent groups in source order. Rules before any User-agent line form a `*` group. */
	readonly groups: readonly RobotsGroup[];
	/** Distinct absolute HTTP(S) Sitemap URLs in source order. */
	readonly sitemaps: readonly string[];
	/** Directives this parser does not interpret, such as `crawl-delay` or `host`. */
	readonly extensions: readonly RobotsRecord[];
	/** Every recognized `field: value` line, including those above. */
	readonly records: readonly RobotsRecord[];
}

/**
 * Parse robots.txt text. Comments, blank lines and lines without a colon are skipped.
 * The caller bounds the input size and owns fetching and HTTP status policy.
 */
export function parse(text: string): RobotsDocument {
	const records: RobotsRecord[] = [];
	const sitemaps = new Set<string>();
	const extensions: RobotsRecord[] = [];
	const groups: Array<{ userAgents: string[]; rules: RobotsRule[] }> = [];
	let group: { userAgents: string[]; rules: RobotsRule[] } | undefined;
	let seenRule = false;

	for (const [index, sourceLine] of text.split(/\r?\n/u).entries()) {
		const line = sourceLine.replace(/#.*/u, '').trim();
		if (!line) continue;

		const separator = line.indexOf(':');
		if (separator < 0) continue;

		const field = line.slice(0, separator).trim().toLowerCase();
		const value = line.slice(separator + 1).trim();
		const record = { field, value, line: index + 1 } satisfies RobotsRecord;
		records.push(record);

		if (field === 'user-agent') {
			if (!group || seenRule) {
				group = { userAgents: [], rules: [] };
				groups.push(group);
				seenRule = false;
			}

			if (value) group.userAgents.push(value.toLowerCase());
			continue;
		}

		if (field === 'allow' || field === 'disallow') {
			if (!group) {
				group = { userAgents: ['*'], rules: [] };
				groups.push(group);
			}

			seenRule = true;
			if (value || field === 'allow') group.rules.push({ kind: field, pattern: value, line: index + 1 });
			continue;
		}

		if (field === 'sitemap') {
			if (isHttpUrl(value)) sitemaps.add(value);
			continue;
		}

		extensions.push(record);
	}

	return { groups, sitemaps: [...sitemaps], extensions, records };
}

/** Get absolute Sitemap declarations from a parsed robots.txt document. */
export function getSitemapUrls(document: RobotsDocument): readonly string[] {
	return document.sitemaps;
}

/**
 * Evaluate basic robots Allow/Disallow matching for one URL.
 *
 * This implements longest-pattern selection with Allow winning equal-length
 * ties, plus `*` and terminal `$`. It is intentionally covered by local corpus
 * tests but is not yet claimed Google-parity until the upstream corpus gate runs.
 * A URL with no matching group or rule is allowed.
 *
 * @throws {TypeError} When `input.url` is not an absolute URL.
 */
export function match(document: RobotsDocument, input: { readonly userAgent: string; readonly url: string }): boolean {
	const url = new URL(input.url);
	const agent = input.userAgent.toLowerCase();
	const matchingGroups: RobotsGroup[] = [];
	let best = -1;
	for (const group of document.groups) {
		let specificity = -1;
		for (const token of group.userAgents) {
			if (token === '*') specificity = Math.max(0, specificity);
			else if (agent.includes(token)) specificity = Math.max(token.length, specificity);
		}
		if (specificity < 0 || specificity < best) continue;
		if (specificity > best) {
			matchingGroups.length = 0;
			best = specificity;
		}
		matchingGroups.push(group);
	}
	if (matchingGroups.length === 0) return true;
	const path = comparable(`${url.pathname}${url.search}`);

	let winner: RobotsRule | undefined;
	let winnerLength = -1;
	for (const group of matchingGroups) {
		for (const rule of group.rules) {
			if (rule.pattern.length === 0) continue;
			const pattern = comparable(rule.pattern);
			if (!patternMatches(pattern, path)) continue;
			const literal = pattern.replaceAll('*', '').replace(/%[0-9A-F]{2}/gu, 'x');
			const length = literal.length - Number(pattern.endsWith('$'));
			if (length > winnerLength || (length === winnerLength && rule.kind === 'allow')) {
				winner = rule;
				winnerLength = length;
			}
		}
	}

	return winner?.kind !== 'disallow';
}

/**
 * Compare literal UTF-8 octets consistently. Decode escaped unreserved ASCII and preserve reserved escapes
 * so an encoded slash stays distinct from a path separator. Raw wildcard and anchor characters stay syntax.
 */
function comparable(path: string): string {
	if (!/%|[^\x21-\x7e]/u.test(path)) return path;
	return path.replace(/%([0-9a-f]{2})|[^\x21-\x7e]+/giu, (segment: string, hex?: string) => {
		if (hex !== undefined) {
			const character = String.fromCharCode(Number.parseInt(hex, 16));
			return /^[a-z\d._~-]$/iu.test(character) ? character : '%' + hex.toUpperCase();
		}
		return encodeURIComponent(segment.toWellFormed());
	});
}

/**
 * Match one rule pattern against a path and query without regular expressions.
 *
 * The text before the first `*` must be a prefix, a terminal `$` makes the last segment a
 * suffix, and the segments between are found left to right in the remaining range.
 */
function patternMatches(pattern: string, path: string): boolean {
	const terminal = pattern.endsWith('$');
	const source = terminal ? pattern.slice(0, -1) : pattern;
	if (!source.includes('*')) return terminal ? path === source : path.startsWith(source);
	const parts = source.split('*');
	const first = parts[0]!;
	if (!path.startsWith(first)) return false;
	let position = first.length;
	let end = path.length;
	let last = parts.length;
	if (terminal) {
		const suffix = parts[parts.length - 1]!;
		if (!path.endsWith(suffix)) return false;
		end -= suffix.length;
		last--;
		if (position > end) return false;
	}
	// Each literal search consumes a disjoint path range. KMP avoids attacker
	// controlled regex backtracking while retaining anchored wildcard semantics.
	for (let index = 1; index < last; index++) {
		const literal = parts[index]!;
		if (!literal) continue;
		const found = findLiteral(path, literal, position, end);
		if (found < 0) return false;
		position = found + literal.length;
	}
	return true;
}

/** Linear literal search over one remaining, exclusive-ended path range. */
function findLiteral(value: string, literal: string, start: number, end: number): number {
	const prefix = new Uint32Array(literal.length);
	for (let index = 1, matched = 0; index < literal.length; index++) {
		while (matched > 0 && literal[index] !== literal[matched]) matched = prefix[matched - 1]!;
		if (literal[index] === literal[matched]) matched++;
		prefix[index] = matched;
	}
	for (let index = start, matched = 0; index < end; index++) {
		while (matched > 0 && value[index] !== literal[matched]) matched = prefix[matched - 1]!;
		if (value[index] === literal[matched]) matched++;
		if (matched === literal.length) return index - matched + 1;
	}
	return -1;
}

/** Accept only absolute HTTP(S) Sitemap declarations. */
function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === 'http:' || url.protocol === 'https:';
	} catch {
		return false;
	}
}
