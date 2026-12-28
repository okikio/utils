/**
 * Executable links from Hono registration sites to local tests, checked against actual sites and local source, and
 * the review status of sites without a link.
 *
 * @module
 */
import { readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { Root, Upstream } from './corpus.ts';
import type { LinkType, RegistrationType, ReviewType } from './types.ts';

/** Validate executable links against actual registration sites and local executable source. */
export async function links(
	registrations: ReadonlyMap<string, readonly RegistrationType[]>,
): Promise<Readonly<{ links: readonly LinkType[]; audit: readonly ReviewType[] }>> {
	const paths = [
		join(Root, 'tests/fixtures/hono/contracts/coverage.json'),
		join(Root, 'tests/fixtures/hono/proxy/coverage.json'),
		join(Root, 'tests/fixtures/hono/compose/coverage.json'),
	];
	const result: LinkType[] = [];
	const audit: ReviewType[] = [];
	for (const path of paths) {
		let text: string;
		try {
			text = await readFile(path, 'utf8');
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
			throw error;
		}
		const parsed: unknown = JSON.parse(text);
		if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
			const header = parsed as Record<string, unknown>;
			const nested = header.upstream !== null && typeof header.upstream === 'object' && !Array.isArray(header.upstream);
			const pin = nested ? header.upstream as Record<string, unknown> : header;
			if (
				pin.commit !== undefined && pin.commit !== Upstream.commit ||
				pin.version !== undefined && pin.version !== Upstream.version ||
				pin.repository !== undefined && pin.repository !== Upstream.repository
			) {
				throw new Error(`Executable mapping uses a different Hono pin: ${path}`);
			}
		}
		let entries: unknown[] = [];
		if (Array.isArray(parsed)) entries = parsed;
		else if (parsed !== null && typeof parsed === 'object' && 'cases' in parsed && Array.isArray(parsed.cases)) {
			entries = parsed.cases;
		}
		if (entries.length === 0) throw new Error(`Empty or unsupported provenance links: ${path}`);
		for (const entry of entries) {
			if (entry === null || typeof entry !== 'object') throw new Error(`Invalid provenance link in ${path}`);
			const link = entry as Record<string, unknown>;
			if (
				typeof link.upstreamPath !== 'string' || typeof link.registrationLine !== 'number' ||
				typeof link.localFile !== 'string' || typeof link.behavior !== 'string' || typeof link.disposition !== 'string'
			) {
				throw new Error(`Incomplete provenance link: ${JSON.stringify(link)}`);
			}
			const sites = registrations.get(link.upstreamPath)?.filter((site) =>
				site.kind === 'test' && site.site.line === link.registrationLine
			) ?? [];
			if (sites.length === 0) {
				throw new Error(`Missing upstream registration: ${link.upstreamPath}:${link.registrationLine}`);
			}
			if (sites.length !== 1) {
				throw new Error(`Ambiguous upstream registration line: ${link.upstreamPath}:${link.registrationLine}`);
			}
			if (
				!link.localFile.startsWith('tests/') || !link.localFile.endsWith('.test.ts') || link.localFile.includes('..')
			) {
				throw new Error(`Invalid local executable path: ${link.localFile}`);
			}
			const local = await readFile(join(Root, link.localFile), 'utf8');
			if (typeof link.localTestTitle === 'string' && !local.includes(link.localTestTitle)) {
				throw new Error(`Missing local test title: ${link.localTestTitle}`);
			}
			result.push({
				...link,
				upstreamPath: link.upstreamPath,
				registrationLine: link.registrationLine,
				localFile: link.localFile,
				behavior: link.behavior,
				disposition: link.disposition,
				coverageSource: relative(Root, path).replaceAll('\\', '/'),
			});
		}
		let reviews: unknown[] = [];
		if (parsed !== null && typeof parsed === 'object' && 'audit' in parsed && Array.isArray(parsed.audit)) {
			reviews = parsed.audit;
		}
		const reviewed = new Map<string, Set<number>>();
		for (const value of reviews) {
			if (value === null || typeof value !== 'object') throw new Error(`Invalid applicability review in ${path}`);
			const review = value as Record<string, unknown>;
			if (
				typeof review.upstreamPath !== 'string' || typeof review.registrationLine !== 'number' ||
				typeof review.behavior !== 'string' || typeof review.disposition !== 'string'
			) {
				throw new Error(`Incomplete applicability review: ${JSON.stringify(review)}`);
			}
			const sites = registrations.get(review.upstreamPath)?.filter((site) =>
				site.kind === 'test' && site.site.line === review.registrationLine
			) ?? [];
			if (sites.length !== 1) {
				throw new Error(`Invalid applicability source site: ${review.upstreamPath}:${review.registrationLine}`);
			}
			const lines = reviewed.get(review.upstreamPath) ?? new Set<number>();
			if (lines.has(review.registrationLine)) {
				throw new Error(`Duplicate applicability review: ${review.upstreamPath}:${review.registrationLine}`);
			}
			lines.add(review.registrationLine);
			reviewed.set(review.upstreamPath, lines);
			audit.push({
				...review,
				upstreamPath: review.upstreamPath,
				registrationLine: review.registrationLine,
				behavior: review.behavior,
				disposition: review.disposition,
				coverageSource: relative(Root, path).replaceAll('\\', '/'),
			});
		}
		if (path === join(Root, 'tests/fixtures/hono/compose/coverage.json') && !reviewed.has('src/compose.test.ts')) {
			throw new Error('The complete compose applicability audit is required.');
		}
		for (const [upstreamPath, lines] of reviewed) {
			const missing = registrations.get(upstreamPath)?.filter((site) =>
				site.kind === 'test' && !lines.has(site.site.line)
			) ?? [];
			if (missing.length > 0) {
				throw new Error(
					`Incomplete applicability audit for ${upstreamPath}: ${missing.map((site) => site.site.line).join(', ')}`,
				);
			}
		}
	}
	return { links: result, audit };
}

/** Classify unmapped registrations as review work; preserved suites never become excluded by default. */
export function missingStatus(category: string): string {
	if (
		['core-fetch-contract', 'router-contract', 'proxy-contract', 'http-component', 'helper-component'].includes(
			category,
		)
	) {
		return 'unmapped-contract-candidate';
	}
	if (category === 'host-integration') return 'unmapped-host-contract';
	if (category === 'type-contract') return 'unmapped-type-contract';
	if (category === 'build-contract') return 'unmapped-build-contract';
	return 'unmapped-programming-model';
}
