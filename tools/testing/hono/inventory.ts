/**
 * Preserve and index the complete pinned Hono test source without executing it.
 *
 * `capture <checkout>` copies test bytes and the MIT license. `write` derives
 * the AST index; `check` verifies hashes, generated output,
 * and executable provenance links. Static registrations are source sites, not
 * expanded or passed tests. Neither callback code nor `each` tables are run.
 *
 * | Module            | Owns                                                            |
 * | ----------------- | --------------------------------------------------------------- |
 * | `inventory.ts`    | the `capture`, `write` and `check` commands and the inventory   |
 * | `corpus.ts`       | the upstream pin, file listing, hashes, JSON output and capture |
 * | `registration.ts` | lexical indexing of suites, tests, assertions and shared hooks  |
 * | `scope.ts`        | the reviewed scope of each preserved suite                      |
 * | `links.ts`        | executable links to local tests and the status of unlinked ones |
 * | `types.ts`        | the records all of these share                                  |
 * @module
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { capture, Corpus, files, hash, json, Upstream } from './corpus.ts';
import { links, missingStatus } from './links.ts';
import { indexSource, sharedSource } from './registration.ts';
import { scope } from './scope.ts';
import type { RegistrationType, SourceType, SpanType } from './types.ts';

/** Recompute source hashes and derived evidence; check mode rejects drift without writing. */
async function generate(check: boolean): Promise<void> {
	const manifest = JSON.parse(await readFile(join(Corpus, 'manifest.json'), 'utf8')) as {
		upstream: typeof Upstream;
		license: { path: string; sha256: string };
		sources: SourceType[];
	};
	if (JSON.stringify(manifest.upstream) !== JSON.stringify(Upstream)) throw new Error('Hono pin changed.');
	if (hash(await readFile(join(Corpus, manifest.license.path))) !== manifest.license.sha256) {
		throw new Error('Hono license changed.');
	}
	// Local routing is derived from this program; changing it does not recapture or rehash upstream bytes.
	if (!check) manifest.sources = manifest.sources.map((entry) => ({ ...entry, scope: scope(entry.path) }));
	const indexed: Array<
		SourceType & {
			upstreamUrl: string;
			registrations: readonly RegistrationType[];
			hooks: readonly SpanType[];
			factories: readonly SpanType[];
		}
	> = [];
	const registrations = new Map<string, readonly RegistrationType[]>();
	const seen = new Set<string>();
	for (const entry of manifest.sources) {
		if (seen.has(entry.path)) throw new Error(`Duplicate source: ${entry.path}`);
		seen.add(entry.path);
		if (entry.preserved.includes('..') || !entry.preserved.startsWith('source/')) {
			throw new Error('Invalid preserved source path.');
		}
		const bytes = await readFile(join(Corpus, entry.preserved));
		if (bytes.length !== entry.bytes || hash(bytes) !== entry.sha256) {
			throw new Error(`Source hash mismatch: ${entry.path}`);
		}
		if (JSON.stringify(entry.scope) !== JSON.stringify(scope(entry.path))) {
			throw new Error(`Scope classification drift: ${entry.path}`);
		}
		const sites = /\.test\.tsx?$/.test(entry.path) ? indexSource(entry.path, bytes.toString('utf8')) : [];
		registrations.set(entry.path, sites);
		indexed.push({
			...entry,
			upstreamUrl: `${Upstream.repository}/blob/${Upstream.commit}/${entry.path}`,
			registrations: sites,
			...(/\.test\.tsx?$/.test(entry.path)
				? sharedSource(entry.path, bytes.toString('utf8'))
				: { hooks: [], factories: [] }),
		});
	}
	const preserved = (await files(join(Corpus, 'source'))).map((path) => relative(Corpus, path).replaceAll('\\', '/'));
	if (
		preserved.length !== manifest.sources.length ||
		preserved.some((path) => !manifest.sources.some((entry) => entry.preserved === path))
	) {
		throw new Error('Preserved source inventory has missing or unexpected files.');
	}
	const all = [...registrations.values()].flat();
	const categoryCounts = Object.fromEntries(
		[...new Set(manifest.sources.map((source) => source.scope.category))].sort().map((
			category,
		) => [category, manifest.sources.filter((source) => source.scope.category === category).length]),
	);
	const evidence = await links(registrations);
	const mapped = evidence.links;
	const coverage = indexed.map((entry) => ({
		...entry,
		registrations: entry.registrations.map((site) => ({
			...site,
			review: evidence.audit.filter((review) =>
				review.upstreamPath === entry.path && review.registrationLine === site.site.line
			),
			coverage: site.kind === 'suite' ? { status: 'suite-container', claims: [] } : (() => {
				const claims = mapped.filter((link) =>
					link.upstreamPath === entry.path && link.registrationLine === site.site.line
				);
				return {
					status: claims.length > 0 ? 'linked-contract-no-execution-receipt' : missingStatus(entry.scope.category),
					claims,
				};
			})(),
		})),
	}));
	const unmapped = coverage.flatMap((entry) =>
		entry.registrations.filter((site) => site.coverage.status.startsWith('unmapped-'))
	);
	const document = {
		schemaVersion: 1,
		upstream: Upstream,
		countMeaning:
			'Static lexical sites. each, loops, conditional registration and shared router factories are not expanded; no suite execution is implied.',
		totals: {
			sources: manifest.sources.length,
			suites: all.filter((entry) => entry.kind === 'suite').length,
			testSites: all.filter((entry) => entry.kind === 'test').length,
			computedTitles: all.filter((entry) => entry.titleKind === 'computed').length,
			eachSites: all.filter((entry) => entry.each.length > 0).length,
			dynamicSites: all.filter((entry) => entry.dynamicContexts.length > 0).length,
			linkedContracts: mapped.length,
			auditedTestSites: evidence.audit.length,
			linkedTestSites:
				coverage.flatMap((entry) => entry.registrations).filter((site) =>
					site.coverage.status === 'linked-contract-no-execution-receipt'
				).length,
			unmappedByStatus: Object.fromEntries(
				[...new Set(unmapped.map((site) => site.coverage.status))].sort().map((
					status,
				) => [status, unmapped.filter((site) => site.coverage.status === status).length]),
			),
			categoryCounts,
		},
		links: mapped,
		audit: evidence.audit,
		sources: coverage,
	};
	const output = `${JSON.stringify(document, null, '\t')}\n`;
	const path = join(Corpus, 'inventory.json');
	if (check) {
		if (!isDeepStrictEqual(JSON.parse(await readFile(path, 'utf8')), document)) {
			throw new Error('Hono AST inventory is stale; run write.');
		}
	} else {
		await json(join(Corpus, 'manifest.json'), manifest);
		await writeFile(path, output);
	}
	console.log(JSON.stringify(document.totals));
}

if (import.meta.main) {
	const [mode = 'check', checkout] = Deno.args;
	if (mode === 'capture') {
		if (!checkout) throw new Error('capture requires a pinned checkout directory.');
		await capture(resolve(checkout));
		await generate(false);
	} else if (mode === 'write' || mode === 'check') await generate(mode === 'check');
	else throw new Error(`Unknown inventory operation: ${mode}`);
}
