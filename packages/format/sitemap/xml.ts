import { type XmlAttributeIterator, type XmlElement, type XmlNode } from '@std/xml';
import {
	type SitemapAlternate,
	type SitemapFormat,
	type SitemapParsePolicy,
	type SitemapProblem,
	type SitemapRecord,
} from './mod.ts';
import { LEGACY_SITEMAP_NAMESPACE, SITEMAP_NAMESPACE } from './namespaces.ts';
import { isHttpUrl } from './content.ts';

/** A selected element can receive several text and CDATA events before it closes. */
interface CapturedXmlText {
	readonly tagName: 'loc' | 'link' | 'lastmod' | 'changefreq' | 'priority';
	text: string;
}

/** Accumulate fields for the active XML record before emitting its public projection. */
interface MutableXmlRecord {
	readonly kind: 'url' | 'sitemap';
	url?: string;
	lastModified?: string;
	changeFrequency?: string;
	priority?: number;
	alternates: SitemapAlternate[];
}

/** Normalize start events from tree traversal and incremental XML callbacks for the same reducer. */
interface XmlStart {
	readonly rawName: string;
	readonly uri?: string;
	readonly attributes: Readonly<Record<string, string>>;
}

/** Sitemap semantic reducer shared by complete-tree and streaming @std/xml APIs. */
class SitemapXmlCollector {
	/** One default namespace per open element; popping restores the parent's namespace after a local override. */
	readonly #defaultNamespaces: (string | undefined)[] = [];
	readonly #policy: SitemapParsePolicy;
	readonly #fallbackEmit: (record: SitemapRecord) => void;
	/** Only a selected text field is retained; unrelated parser text is ignored. */
	#capture: CapturedXmlText | undefined;
	/** Fields wait for record completion so optional metadata can follow its location. */
	#current: MutableXmlRecord | undefined;
	#format: SitemapFormat | undefined;
	/** Keep a semantic root-namespace rejection separate from XML syntax diagnostics. */
	#namespaceProblem: SitemapProblem | undefined;

	/** Share semantic state across complete-tree and streaming XML adapters without owning their source. */
	constructor(policy: SitemapParsePolicy, emit: (record: SitemapRecord) => void) {
		this.#policy = policy;
		this.#fallbackEmit = emit;
	}

	/** Return format evidence observed so far; an unfinished or unsupported source can remain unknown. */
	format(): SitemapFormat | undefined {
		return this.#format;
	}

	/** Return the root namespace mismatch separately from syntax errors owned by the XML parser. */
	namespaceProblem(): SitemapProblem | undefined {
		return this.#namespaceProblem;
	}

	/** Translate STD callbacks into the same reducer events as tree traversal, including CDATA text. */
	callbacks(emit: (record: SitemapRecord) => void) {
		return {
			onStartElement: (
				name: string,
				_colonIndex: number,
				uri: string | undefined,
				attributes: XmlAttributeIterator,
			) => this.start({ rawName: name, ...(uri ? { uri } : {}), attributes: attributesToRecord(attributes) }, emit),
			onText: (text: string) => this.text(text),
			onCData: (text: string) => this.text(text),
			onEndElement: (name: string, _colonIndex: number, uri: string | undefined) => this.end(name, uri, emit),
		};
	}

	/** Push inherited default namespace and admit format-specific record/text capture at element entry. */
	start(input: XmlStart, emit = this.#fallbackEmit): void {
		const inheritedDefault = this.#defaultNamespaces.at(-1);
		const defaultNamespace = input.attributes.xmlns ?? inheritedDefault;
		this.#defaultNamespaces.push(defaultNamespace);
		const local = localName(input.rawName);
		const uri = resolvedElementNamespace(input.rawName, input.uri, defaultNamespace);
		if (!this.#format) {
			if (local === 'rss') this.#format = 'rss';
			else if (local === 'feed') this.#format = 'atom';
			else if (
				sitemapElement(local, uri, 'urlset', this.#policy) || sitemapElement(local, uri, 'sitemapindex', this.#policy)
			) {
				this.#format = 'xml';
			} else if (this.#defaultNamespaces.length === 1 && (local === 'urlset' || local === 'sitemapindex')) {
				this.#namespaceProblem = {
					code: 'unexpected_sitemap_namespace',
					message: `Expected Sitemap namespace ${SITEMAP_NAMESPACE}, received ${uri ?? '(none)'}.`,
				};
			}
		}

		if (sitemapElement(local, uri, 'url', this.#policy)) this.#current = { kind: 'url', alternates: [] };
		else if (sitemapElement(local, uri, 'sitemap', this.#policy)) this.#current = { kind: 'sitemap', alternates: [] };

		if (this.#current && sitemapElement(local, uri, 'loc', this.#policy)) {
			this.#capture = { tagName: 'loc', text: '' };
			return;
		}
		if (
			this.#current && ['lastmod', 'changefreq', 'priority'].includes(local) &&
			sitemapElement(local, uri, local, this.#policy)
		) {
			this.#capture = { tagName: local as CapturedXmlText['tagName'], text: '' };
			return;
		}
		if (local !== 'link') return;
		const href = getAttribute(input.attributes, 'href')?.trim();
		const rel = getAttribute(input.attributes, 'rel')?.trim().toLowerCase();
		const hreflang = getAttribute(input.attributes, 'hreflang')?.trim().toLowerCase();
		if (this.#current && href && isHttpUrl(href) && rel === 'alternate' && hreflang) {
			if (!this.#current.alternates.some((entry) => entry.href === href && entry.hreflang === hreflang)) {
				this.#current.alternates.push({ href, hreflang });
			}
			return;
		}
		const isAtomPageLink = this.#format === 'atom' && (rel === undefined || rel === '' || rel === 'alternate');
		if (href && isHttpUrl(href) && isAtomPageLink) {
			emit({ kind: 'url', loc: href, format: 'atom', alternates: [] });
		}
		if (!href && this.#format === 'rss' && !input.rawName.includes(':')) {
			this.#capture = { tagName: 'link', text: '' };
		}
	}

	/** Append only selected field text; unrelated document text does not become a record location. */
	text(value: string): void {
		if (this.#capture) this.#capture.text += value;
	}

	/** Finalize the selected field or record before popping its element namespace. */
	end(rawName: string, callbackUri?: string, emit = this.#fallbackEmit): void {
		const defaultNamespace = this.#defaultNamespaces.at(-1);
		const local = localName(rawName);
		const uri = resolvedElementNamespace(rawName, callbackUri, defaultNamespace);
		if (
			this.#capture && local === this.#capture.tagName && (
				this.#capture.tagName === 'link' || sitemapElement(local, uri, this.#capture.tagName, this.#policy)
			)
		) {
			const value = this.#capture.text.trim();
			if (this.#capture.tagName === 'loc' && isHttpUrl(value)) {
				if (this.#current) this.#current.url = value;
				else emit({ kind: 'url', loc: value, format: this.#format ?? 'xml', alternates: [] });
			} else if (this.#capture.tagName === 'lastmod' && this.#current && value) {
				this.#current.lastModified = value;
			} else if (this.#capture.tagName === 'changefreq' && this.#current && value) {
				this.#current.changeFrequency = value;
			} else if (this.#capture.tagName === 'priority' && this.#current && value) {
				const priority = Number(value);
				if (Number.isFinite(priority)) this.#current.priority = priority;
			} else if (this.#capture.tagName === 'link' && isHttpUrl(value)) {
				emit({ kind: 'url', loc: value, format: this.#format ?? 'rss', alternates: [] });
			}
			this.#capture = undefined;
		}

		const recordUrl = this.#current?.url;
		if (
			(sitemapElement(local, uri, 'url', this.#policy) || sitemapElement(local, uri, 'sitemap', this.#policy)) &&
			recordUrl
		) {
			const record = this.#current!;
			if (record.kind === 'sitemap') {
				emit({
					kind: 'sitemap',
					loc: recordUrl,
					format: 'xml',
					...(record.lastModified ? { lastModified: record.lastModified } : {}),
					alternates: record.alternates,
				});
			} else {
				emit({
					kind: 'url',
					loc: recordUrl,
					format: this.#format ?? 'xml',
					...(record.lastModified ? { lastModified: record.lastModified } : {}),
					...(record.changeFrequency ? { changeFrequency: record.changeFrequency } : {}),
					...(record.priority !== undefined ? { priority: record.priority } : {}),
					alternates: record.alternates,
				});
			}
			this.#current = undefined;
		}
		this.#defaultNamespaces.pop();
	}
}

/** Replay a complete tree through the streaming reducer with inherited default namespace evidence. */
function walkXmlElement(
	element: XmlElement,
	collector: SitemapXmlCollector,
	inheritedDefaultNamespace?: string,
): void {
	const attributes = element.attributes;
	const defaultNamespace = attributes.xmlns ?? inheritedDefaultNamespace;
	const uri = element.name.uri ?? (element.name.prefix === undefined ? defaultNamespace : undefined);
	collector.start({ rawName: element.name.raw, ...(uri ? { uri } : {}), attributes });
	for (const child of element.children) walkXmlNode(child, collector, defaultNamespace);
	collector.end(element.name.raw, uri);
}

/** Forward only elements and character data; comments cannot supply sitemap field values. */
function walkXmlNode(node: XmlNode, collector: SitemapXmlCollector, defaultNamespace?: string): void {
	if (node.type === 'element') {
		walkXmlElement(node, collector, defaultNamespace);
	} else if (node.type === 'text' || node.type === 'cdata') {
		collector.text(node.text);
	}
}

/** Copy ephemeral parser attributes while their callback scope is valid. */
function attributesToRecord(attributes: XmlAttributeIterator): Readonly<Record<string, string>> {
	const values: Record<string, string> = {};
	for (let index = 0; index < attributes.count; index += 1) {
		values[attributes.getName(index)] = attributes.getValue(index);
	}
	return values;
}

/** STD omits a URI for unprefixed elements; use the tracked default only for those names. */
function resolvedElementNamespace(
	rawName: string,
	callbackUri: string | undefined,
	defaultNamespace: string | undefined,
): string | undefined {
	return rawName.includes(':') ? callbackUri : defaultNamespace;
}

/** Standards requires the 0.9 namespace. Lenient also accepts an empty namespace and the legacy Google namespace. */
function sitemapElement(
	local: string,
	uri: string | undefined,
	expectedLocal: string,
	policy: SitemapParsePolicy,
): boolean {
	if (local !== expectedLocal) return false;
	if (uri === SITEMAP_NAMESPACE) return true;
	return policy === 'lenient' && (uri === undefined || uri === '' || uri === LEGACY_SITEMAP_NAMESPACE);
}

/** Compare semantic tag names independently of the source's namespace prefix spelling. */
function localName(rawName: string): string {
	const separator = rawName.indexOf(':');
	return (separator < 0 ? rawName : rawName.slice(separator + 1)).toLowerCase();
}

/** Find a semantic attribute by local name without assuming one authored namespace prefix. */
function getAttribute(attributes: Readonly<Record<string, string>>, local: string): string | undefined {
	for (const [name, value] of Object.entries(attributes)) {
		if (localName(name) === local) return value;
	}
	return undefined;
}
export { SitemapXmlCollector, walkXmlElement };
