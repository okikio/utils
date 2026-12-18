/** Namespace used by standard sitemap XML elements. */
const SITEMAP_NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9';
/** The historical Google sitemap namespace uses the same record elements as the 0.9 namespace. */
const LEGACY_SITEMAP_NAMESPACE = 'http://www.google.com/schemas/sitemap/0.84';
/** Maximum prefix retained to detect the XML format. */
const XML_PREFIX_BYTES = 4 * 1024;
/** Maximum bytes supplied to the XML parser at one time. */
const XML_PARSER_CHUNK_BYTES = 64 * 1024;
/** Maximum nesting accepted while collecting sitemap elements. */
const XML_MAX_DEPTH = 256;
/** Maximum attributes allowed on a sitemap element. */
const XML_MAX_ATTRIBUTES = 4_096;
export {
	LEGACY_SITEMAP_NAMESPACE,
	SITEMAP_NAMESPACE,
	XML_MAX_ATTRIBUTES,
	XML_MAX_DEPTH,
	XML_PARSER_CHUNK_BYTES,
	XML_PREFIX_BYTES,
};
