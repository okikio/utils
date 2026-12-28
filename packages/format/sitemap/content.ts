import { XmlSyntaxError } from '@std/xml';
import { type SitemapParsePolicy, type SitemapProblem, type SitemapRecord } from './mod.ts';

/** Retain one unfinished line across decoded chunks and await each admitted record callback. */
async function parseTextStream(
	source: AsyncIterable<Uint8Array<ArrayBufferLike>>,
	policy: SitemapParsePolicy,
	report: (problem: SitemapProblem) => void,
	onRecord: (record: SitemapRecord) => void | Promise<void>,
): Promise<void> {
	const decoder = new TextDecoder();
	let buffer = '';
	for await (const chunk of source) {
		buffer += decoder.decode(chunk, { stream: true });
		const lines = buffer.split(/\r?\n/u);
		buffer = lines.pop() ?? '';
		for (const line of lines) await consumeTextLine(line, policy, report, onRecord);
	}
	buffer += decoder.decode();
	await consumeTextLine(buffer, policy, report, onRecord);
}

/** Admit absolute HTTP(S) locations and record tolerated comments without treating them as URLs. */
async function consumeTextLine(
	line: string,
	policy: SitemapParsePolicy,
	report: (problem: SitemapProblem) => void,
	onRecord: (record: SitemapRecord) => void | Promise<void>,
): Promise<void> {
	const value = line.replace(/^\uFEFF/u, '').trim();
	if (!value) return;
	if (value.startsWith('#')) {
		if (policy === 'lenient') {
			report({
				code: 'nonstandard_text_comment',
				message: 'Accepted a non-standard comment in a text sitemap.',
			});
		}
		return;
	}
	if (isHttpUrl(value)) await onRecord({ kind: 'url', loc: value, format: 'text', alternates: [] });
}

/** Merge already-admitted identities; the complete-input code-unit guard bounds source alternate data. */
function pushRecord(records: SitemapRecord[], indices: Map<string, number>, record: SitemapRecord): void {
	const key = `${record.kind}\0${record.loc}`;
	const existingIndex = indices.get(key);
	if (existingIndex === undefined) {
		indices.set(key, records.length);
		records.push(record);
		return;
	}
	const existing = records[existingIndex];
	if (!existing || existing.kind !== record.kind) return;
	const alternates = [...existing.alternates];
	for (const alternate of record.alternates) {
		if (!alternates.some((value) => value.href === alternate.href && value.hreflang === alternate.hreflang)) {
			alternates.push(alternate);
		}
	}
	const addLastModified = !existing.lastModified && record.lastModified;
	records[existingIndex] = {
		...existing,
		...(addLastModified ? { lastModified: record.lastModified } : {}),
		alternates,
	} as SitemapRecord;
}

/** Classify known XML syntax failure while leaving unexpected implementation errors to propagate. */
function xmlProblem(error: XmlSyntaxError): SitemapProblem {
	const message = error.message;
	const doctype = message.toLowerCase().includes('doctype');
	return {
		code: doctype ? 'doctype_not_allowed' : 'malformed_xml',
		message: doctype ? 'DOCTYPE is not allowed in sitemap XML.' : message,
	};
}

/** Validate supported absolute URL protocols; this is not network authorization or host allowlisting. */
function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === 'http:' || url.protocol === 'https:';
	} catch {
		return false;
	}
}

/** Prefer an explicit plain-text media type or filename hint when selecting the parser. */
function isTextSource(url: string, contentType: string): boolean {
	return contentType.includes('text/plain') || /\.txt(?:\.gz)?(?:$|[?#])/iu.test(url);
}

/** Recognize XML/feed hints without claiming their bytes are well formed. */
function isXmlSource(url: string, contentType: string): boolean {
	if (contentType.includes('xml') || contentType.includes('rss') || contentType.includes('atom')) return true;
	return /\.(?:xml|rss|atom)(?:\.gz)?(?:$|[?#])/iu.test(url);
}

/** Use content sniffing only when metadata did not already identify an XML source. */
function looksLikeXml(text: string, url: string, contentType: string): boolean {
	return isXmlSource(url, contentType) || /^\s*</u.test(text);
}
export { isHttpUrl, isTextSource, isXmlSource, looksLikeXml, parseTextStream, pushRecord, xmlProblem };
