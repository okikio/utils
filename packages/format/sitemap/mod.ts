/**
 * Read sitemap, feed, and plain-text sources through one record model. Preserve
 * whether a location names a page or another sitemap, along with alternate links
 * and malformed-document evidence.
 *
 * Use locations() for URL strings, inspect() for records and bounded diagnostics,
 * and parseStream() for incremental ingestion. Choose a standards or lenient
 * policy for imperfect sources. The application fetches nested indexes and sets
 * network, input-byte, and source-count budgets; parsing does not choose crawl priority.
 *
 * @example
 * ```ts
 * import * as sitemap from '@okikio/format/sitemap';
 * const text = [
 *   '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
 *   '<url><loc>https://example.com/guide</loc></url>',
 *   '</urlset>',
 * ].join('');
 * console.log(JSON.stringify(sitemap.locations({ url: 'https://example.com/sitemap.xml', contentType: 'application/xml', text })));
 * ```
 *
 * @module
 */
import type { CleanupOutcome } from '@okikio/streams/reader';
import { parse as parseXmlDocument, parseXmlRecordsFromBytes, XmlSyntaxError } from '@std/xml';
import {
	isHttpUrl,
	isTextSource,
	isXmlSource,
	looksLikeXml,
	parseTextStream,
	pushRecord,
	xmlProblem,
} from './content.ts';
import { detectXmlVersion, SitemapByteLimitReached, SitemapByteSource } from './bytes.ts';
import { XML_MAX_ATTRIBUTES, XML_MAX_DEPTH } from './namespaces.ts';
import { SitemapXmlCollector, walkXmlElement } from './xml.ts';

/** Syntax policy for imperfect real-world sitemap inputs. */
export type SitemapParsePolicy = 'standards' | 'lenient';

/** One localized alternate declared beside a sitemap URL. */
export interface SitemapAlternate {
	/** URL associated with this parsed resource reference. */
	readonly href: string;
	/** Language tag declared for this alternate source location. */
	readonly hreflang: string;
}

/** Source format that produced a normalized sitemap record. */
export type SitemapFormat = 'xml' | 'rss' | 'atom' | 'text';

/** One page/resource URL declared by a sitemap source. */
export interface SitemapUrlRecord {
	/** Stable discriminant that selects the documented variant. */
	readonly kind: 'url';
	/** Location declared by the source document. */
	readonly loc: string;
	/** Selected external representation format. */
	readonly format: SitemapFormat;
	/** Optional source modification instant reported by the external document. */
	readonly lastModified?: string;
	/** Optional change-frequency hint declared by the sitemap source. */
	readonly changeFrequency?: string;
	/** Optional sitemap priority hint; it does not establish crawl order or source authority. */
	readonly priority?: number;
	/** Alternate language locations declared by the source. */
	readonly alternates: readonly SitemapAlternate[];
}

/** One child source declared by an XML sitemap index. */
export interface SitemapSourceRecord {
	/** Stable discriminant that selects the documented variant. */
	readonly kind: 'sitemap';
	/** Location declared by the source document. */
	readonly loc: string;
	/** Selected external representation format. */
	readonly format: 'xml';
	/** Optional source modification instant reported by the external document. */
	readonly lastModified?: string;
	/** Alternate language locations declared by the source. */
	readonly alternates: readonly SitemapAlternate[];
}

/** Format-neutral record produced by one sitemap resource. */
export type SitemapRecord = SitemapUrlRecord | SitemapSourceRecord;

/** Non-fatal or fatal parser evidence retained for the caller. */
export interface SitemapProblem {
	/** Stable machine-readable reason that callers can inspect without matching message text. */
	readonly code:
		| 'doctype_not_allowed'
		| 'malformed_xml'
		| 'nonstandard_text_comment'
		| 'unexpected_sitemap_namespace'
		| 'input_limit'
		| 'record_limit'
		| 'url_limit'
		| 'unsupported_format';
	/** Human-readable explanation; use the stable code or discriminant for program decisions. */
	readonly message: string;
}

/** Result metadata from an incrementally parsed sitemap source. */
export interface SitemapStreamResult {
	/** Number of encoded bytes represented by this value. */
	readonly byteLength: number;
	/** Whether the reported result was limited by a configured bound. */
	readonly capped: boolean;
	/** Selected external representation format. */
	readonly format?: SitemapFormat;
	/** Parser and format observations associated with the inspected sitemap. */
	readonly problems: readonly SitemapProblem[];
}

/** Complete supplied source. The application owns fetching, decompression and the input string. */
export interface SitemapInputType {
	/** The text of this sitemap input. */
	readonly text: string;
	/** The url of this sitemap input. */
	readonly url: string;
	/** The content type of this sitemap input. */
	readonly contentType?: string;
	/** The policy of this sitemap input. */
	readonly policy?: SitemapParsePolicy;
}

/** Required finite inspection policy; string limits count UTF-16 code units, not encoded bytes. */
export interface SitemapLimitsType {
	/** Reject before XML materialization when the supplied string exceeds this length. */
	readonly maximumCodeUnits: number;
	/** Maximum distinct retained records; repeated kind/location pairs merge within this bound. */
	readonly maximumRecords: number;
	/** Maximum location or alternate URL length. Oversized records are omitted and capped is true. */
	readonly maximumUrlLength: number;
	/** Maximum diagnostic records retained. Zero suppresses messages, not the capped flag. */
	readonly maximumProblems: number;
}

/** Complete-input result distinguishes valid empty input, syntax failure and deliberate truncation. */
export interface SitemapInspectionType {
	/** The records of this sitemap inspection. */
	readonly records: readonly SitemapRecord[];
	/** The format of this sitemap inspection. */
	readonly format?: SitemapFormat;
	/** A policy bound discarded input, records or diagnostic evidence. */
	readonly capped: boolean;
	/** The problems of this sitemap inspection. */
	readonly problems: readonly SitemapProblem[];
}

/**
 * Inspect supplied sitemap text with bounded retained records and diagnostic evidence.
 * XML syntax is owned by STD; only its syntax errors become problems. Unexpected defects still throw.
 * The input-length guard runs before the XML parser, whose tree is materialized for complete inspection.
 * Use parseStream for incremental ingestion. No fetching or nested source traversal occurs here.
 */
export function inspect(input: SitemapInputType, limits: SitemapLimitsType): SitemapInspectionType {
	for (const [key, value] of Object.entries(limits)) {
		if (!Number.isSafeInteger(value) || value < 0) {
			throw new TypeError(`Sitemap ${key} must be a non-negative safe integer.`);
		}
	}
	for (const key of ['maximumCodeUnits', 'maximumRecords', 'maximumUrlLength', 'maximumProblems'] as const) {
		if (!Number.isSafeInteger(limits[key])) throw new TypeError(`Sitemap ${key} is required.`);
	}
	const problems: SitemapProblem[] = [];
	const records: SitemapRecord[] = [];
	const indices = new Map<string, number>();
	let capped = false;
	let format: SitemapFormat | undefined;
	/** All evidence shares one budget, including repetitive text comments. */
	const problem = (value: SitemapProblem): void => {
		if (problems.length < limits.maximumProblems) problems.push(value);
		else capped = true;
	};
	/** Deduplicate only retained records; admission stops before another identity enters the index. */
	const accept = (record: SitemapRecord): void => {
		if (
			record.loc.length > limits.maximumUrlLength ||
			record.alternates.some((entry) => entry.href.length > limits.maximumUrlLength)
		) {
			capped = true;
			problem({ code: 'url_limit', message: 'Sitemap location exceeds maximumUrlLength.' });
			return;
		}
		const key = `${record.kind}\0${record.loc}`;
		if (!indices.has(key) && records.length >= limits.maximumRecords) {
			capped = true;
			problem({ code: 'record_limit', message: 'Sitemap records exceed maximumRecords.' });
			return;
		}
		pushRecord(records, indices, record);
	};
	if (input.text.length > limits.maximumCodeUnits) {
		capped = true;
		problem({ code: 'input_limit', message: 'Sitemap input exceeds maximumCodeUnits.' });
	} else {
		const contentType = input.contentType?.toLowerCase() ?? '';
		if (isTextSource(input.url, contentType)) {
			format = 'text';
			for (const line of input.text.split(/\r?\n/u)) {
				const value = line.replace(/^\uFEFF/u, '').trim();
				if (value.startsWith('#')) {
					if ((input.policy ?? 'lenient') === 'lenient') {
						problem({
							code: 'nonstandard_text_comment',
							message: 'Accepted a non-standard comment in a text sitemap.',
						});
					}
				} else if (isHttpUrl(value)) accept({ kind: 'url', loc: value, format: 'text', alternates: [] });
			}
		} else if (looksLikeXml(input.text, input.url, contentType)) {
			format = 'xml';
			try {
				const document = parseXmlDocument(input.text, {
					xmlVersion: detectXmlVersion(input.text),
					disallowDoctype: true,
					maxDepth: XML_MAX_DEPTH,
					maxAttributes: XML_MAX_ATTRIBUTES,
					trackPosition: false,
				});
				const collector = new SitemapXmlCollector(input.policy ?? 'lenient', accept);
				walkXmlElement(document.root, collector);
				format = collector.format() ?? format;
				const namespace = collector.namespaceProblem();
				if (namespace) problem(namespace);
			} catch (error) {
				if (!(error instanceof XmlSyntaxError)) throw error;
				problem(xmlProblem(error));
			}
		} else problem({ code: 'unsupported_format', message: 'Input is not a supported sitemap representation.' });
	}
	return Object.freeze({
		records: Object.freeze(records),
		...(format === undefined ? {} : { format }),
		capped,
		problems: Object.freeze(problems),
	});
}

/**
 * Parse complete text with the historical permissive array result. Malformed XML still returns [].
 * Use inspect with explicit limits when empty results must be distinguished from rejected evidence.
 */
export function parse(input: SitemapInputType): readonly SitemapRecord[] {
	return inspect(input, {
		maximumCodeUnits: input.text.length,
		maximumRecords: input.text.length,
		maximumUrlLength: input.text.length,
		maximumProblems: 0,
	}).records;
}

/** Get only normalized locations from one complete sitemap resource. */
export function locations(input: {
	readonly text: string;
	readonly url: string;
	readonly contentType?: string;
	readonly policy?: SitemapParsePolicy;
}): readonly string[] {
	return parse(input).map((record) => record.loc);
}

/**
 * Incrementally parse one sitemap/feed/text byte stream.
 *
 * `@std/xml` owns XML tokenization and well-formedness. This module owns sitemap
 * semantics and explicitly resolves default XML namespaces because @std/xml
 * intentionally reports `uri = undefined` for unprefixed element callbacks.
 */
export async function parseStream(input: {
	readonly stream: ReadableStream<Uint8Array<ArrayBufferLike>>;
	readonly url: string;
	readonly contentType?: string;
	readonly policy?: SitemapParsePolicy;
	/** Maximum retained diagnostics; defaults to 128. Excess evidence sets capped and ingestion continues. */
	readonly maximumProblems?: number;
	/** Maximum consumed UTF-8 input bytes. Omitted keeps the legacy unbounded-input policy. */
	readonly maxBytes?: number;
	readonly signal?: AbortSignal;
	/** Retain cleanup when an early parse failure prevents a result from being returned. */
	readonly onCleanup?: (completion: Promise<CleanupOutcome>) => void;
	readonly onRecord: (record: SitemapRecord) => void | Promise<void>;
}): Promise<SitemapStreamResult> {
	const maximumProblems = input.maximumProblems ?? 128;
	if (!Number.isSafeInteger(maximumProblems) || maximumProblems < 0) {
		throw new RangeError('Sitemap maximumProblems must be a non-negative safe integer.');
	}
	const source = new SitemapByteSource(input.stream, input.maxBytes, input.signal, input.onCleanup);
	const problems: SitemapProblem[] = [];
	let evidenceCapped = false;
	/** One budget covers text comments and XML syntax/namespace evidence without retaining dropped messages. */
	const report = (problem: SitemapProblem): void => {
		if (problems.length < maximumProblems) problems.push(problem);
		else evidenceCapped = true;
	};
	let format: SitemapFormat | undefined;
	/** Check cancellation between records already buffered by either format parser. */
	const accept = async (record: SitemapRecord): Promise<void> => {
		input.signal?.throwIfAborted();
		await input.onRecord(record);
		input.signal?.throwIfAborted();
	};
	try {
		await source.prepare();
		const contentType = input.contentType?.toLowerCase() ?? '';
		const prefix = source.prefixText();
		const mode = isTextSource(input.url, contentType)
			? 'text'
			: isXmlSource(input.url, contentType)
			? 'xml'
			: prefix.trimStart().startsWith('<')
			? 'xml'
			: 'text';
		if (mode === 'text') format = 'text';
		if (mode === 'text') {
			await parseTextStream(source.iterate(), input.policy ?? 'lenient', report, accept);
		} else {
			const collector = new SitemapXmlCollector(input.policy ?? 'lenient', () => undefined);
			const records = parseXmlRecordsFromBytes<SitemapRecord>(
				source.iterate(),
				(emit: (record: SitemapRecord) => void) => collector.callbacks(emit),
				{
					xmlVersion: detectXmlVersion(prefix),
					disallowDoctype: true,
					maxDepth: XML_MAX_DEPTH,
					maxAttributes: XML_MAX_ATTRIBUTES,
					trackPosition: false,
					ignoreComments: true,
					ignoreProcessingInstructions: true,
				},
			);
			for await (const record of records) await accept(record);
			format = collector.format();
			const namespaceProblem = collector.namespaceProblem();
			if (namespaceProblem) report(namespaceProblem);
		}
	} catch (error) {
		if (error instanceof SitemapByteLimitReached) {
			// Deliberate caller policy truncation is reported through `capped`.
		} else if (input.signal?.aborted) {
			throw input.signal.reason ?? error;
		} else if (error instanceof XmlSyntaxError) {
			report(xmlProblem(error));
		} else {
			throw error;
		}
	} finally {
		source.close();
	}

	return {
		byteLength: source.byteLength,
		capped: source.capped || evidenceCapped,
		...(format ? { format } : {}),
		problems,
	};
}
