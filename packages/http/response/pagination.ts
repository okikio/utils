import { mergeHeaders } from '@okikio/http/response';
import { defaultParameters, formatUrl, parseBaseUrl } from './result.ts';
import type {
	CursorPageWindow,
	NormalizedPageWindow,
	OffsetPageWindow,
	PageWindow,
	PaginationLinkContext,
	PaginationLinks,
	PaginationMetadata,
	PaginationParameters,
	ResponseHeaders,
} from './types.ts';
import * as recordCore from '@okikio/collection/record';
import { temporal } from '@okikio/duration/temporal';

/** Construct request-aware pagination links without instantiating a response. */
export function pageLinks<const Page extends PageWindow<unknown>>(
	page: Page,
	baseUrl: string | URL,
	parameters: Partial<PaginationParameters> = {},
	custom?: (context: PaginationLinkContext<NormalizedPageWindow<Page>>) => string | URL | undefined,
): PaginationLinks {
	if (custom !== undefined && typeof custom !== 'function') {
		throw new TypeError('Pagination link builder must be a function when provided.');
	}
	const normalizedPage = asPageWindow(page) as NormalizedPageWindow<Page>;
	const names = paginationParameters(parameters);
	const parsed = parseBaseUrl(baseUrl);
	const generated = normalizedPage.kind === 'cursor'
		? cursorLinks(normalizedPage, parsed.url, names)
		: offsetLinks(normalizedPage, parsed.url, names);
	const result: Partial<Record<keyof PaginationLinks, string>> = Object.create(null);
	for (const relation of ['self', 'first', 'previous', 'next', 'last'] as const) {
		const candidate = generated[relation];
		if (candidate === undefined && custom === undefined) continue;
		const replacement = custom?.({
			relation,
			page: normalizedPage,
			url: new URL(parsed.url),
			...(candidate ? { generated: new URL(candidate) } : {}),
		});
		const selected = replacement === undefined ? candidate : new URL(replacement, parsed.url).href;
		if (selected !== undefined) result[relation] = formatUrl(selected, parsed.relative);
	}
	return Object.freeze(result as PaginationLinks);
}

/** Construct RFC 8288 Link and count/page fields from a page window. */
export function pageHeaders<Item>(
	page: PageWindow<Item>,
	url?: string | URL,
	parameters: Partial<PaginationParameters> = {},
): ResponseHeaders {
	const normalizedPage = asPageWindow<Item>(page);
	const pagination = pageMetadata(normalizedPage, true);
	return mergeHeaders(
		url === undefined ? undefined : { Link: linkHeader(pageLinks(normalizedPage, url, parameters)) },
		paginationHeaders(normalizedPage, pagination),
	);
}

/**
 * Build cursor navigation from opaque authored cursors.
 * No last-page link is inferred because a cursor does not reveal a page number.
 *
 * @internal
 */
export function cursorLinks(
	page: CursorPageWindow<unknown>,
	base: URL,
	names: PaginationParameters,
): Partial<Record<keyof PaginationLinks, string>> {
	const self = cursorUrl(base, page.cursor, page.limit, names);
	return {
		self: self.href,
		first: cursorUrl(base, undefined, page.limit, names).href,
		...(page.previousCursor !== undefined
			? { previous: cursorUrl(base, page.previousCursor, page.limit, names).href }
			: {}),
		...(page.nextCursor !== undefined ? { next: cursorUrl(base, page.nextCursor, page.limit, names).href } : {}),
	};
}

/**
 * Build page-number or offset navigation from the selected window.
 * A known total permits a last link; hasMore independently controls next.
 * Each link removes only pagination parameters so filters survive navigation.
 *
 * @internal
 */
export function offsetLinks(
	page: OffsetPageWindow<unknown>,
	base: URL,
	names: PaginationParameters,
): Partial<Record<keyof PaginationLinks, string>> {
	const usePage = page.source === 'page' || page.page !== undefined;
	const currentPage = page.page ?? Math.floor(page.offset / page.limit) + 1;
	const totalPages = page.total === undefined ? undefined : Math.max(1, Math.ceil(page.total / page.limit));
	/** Build each relation from a fresh URL so one relation cannot alter another. */
	const create = (offset: number, pageNumber: number): string => {
		const url = cleanPagination(base, names);
		if (usePage) {
			url.searchParams.set(names.page, String(pageNumber));
			url.searchParams.set(names.perPage, String(page.limit));
		} else {
			url.searchParams.set(names.offset, String(offset));
			url.searchParams.set(names.limit, String(page.limit));
		}
		return url.href;
	};
	return {
		self: create(page.offset, currentPage),
		first: create(0, 1),
		...(page.offset > 0
			? { previous: create(Math.max(0, page.offset - page.limit), Math.max(1, currentPage - 1)) }
			: {}),
		...(page.hasMore ? { next: create(page.offset + page.limit, currentPage + 1) } : {}),
		...(totalPages !== undefined ? { last: create(Math.max(0, (totalPages - 1) * page.limit), totalPages) } : {}),
	};
}

/**
 * Copy the base URL, replace pagination fields and retain non-pagination filters.
 *
 * @internal
 */
export function cursorUrl(base: URL, cursor: string | undefined, limit: number, names: PaginationParameters): URL {
	const url = cleanPagination(base, names);
	if (cursor !== undefined) url.searchParams.set(names.cursor, cursor);
	url.searchParams.set(names.limit, String(limit));
	return url;
}

/**
 * Removes only pagination query fields before new pagination links are generated, preserving filters and sorting.
 *
 * @internal
 */
export function cleanPagination(base: URL, names: PaginationParameters): URL {
	const url = new URL(base);
	for (const name of Object.values(names)) url.searchParams.delete(name);
	return url;
}

/**
 * Describe the selected window without querying or counting its data source.
 * Include exact or estimated totals only when the response policy permits them.
 *
 * @internal
 */
export function pageMetadata(page: PageWindow<unknown>, includeTotals: boolean): PaginationMetadata {
	if (page.kind === 'cursor') {
		return Object.freeze({
			kind: 'cursor',
			limit: page.limit,
			hasMore: page.hasMore,
			...(page.cursor !== undefined ? { cursor: page.cursor } : {}),
			...(includeTotals && page.total !== undefined ? { total: page.total } : {}),
			...(includeTotals && page.approximateTotal !== undefined ? { approximateTotal: page.approximateTotal } : {}),
			...(page.expiresAt !== undefined ? { expiresAt: String(page.expiresAt) } : {}),
		});
	}
	const currentPage = page.page ?? Math.floor(page.offset / page.limit) + 1;
	return Object.freeze({
		kind: 'offset',
		limit: page.limit,
		hasMore: page.hasMore,
		offset: page.offset,
		page: currentPage,
		perPage: page.limit,
		...(includeTotals && page.total !== undefined
			? { total: page.total, totalPages: Math.ceil(page.total / page.limit) }
			: {}),
		...(includeTotals && page.approximateTotal !== undefined ? { approximateTotal: page.approximateTotal } : {}),
	});
}

/**
 * Render declared counts and page coordinates as transport fields.
 * Exact totals take precedence over estimated totals in Preference-Applied;
 * this function does not verify the data source's count.
 *
 * @internal
 */
export function paginationHeaders(page: PageWindow<unknown>, metadata: PaginationMetadata): ResponseHeaders {
	const fields: Record<string, string> = Object.create(null);
	fields['X-Per-Page'] = String(page.limit);
	if (page.total !== undefined) {
		fields['X-Total-Count'] = String(page.total);
		fields['Preference-Applied'] = 'count=exact';
	}
	if (page.approximateTotal !== undefined) {
		fields['X-Approximate-Total-Count'] = String(page.approximateTotal);
		if (page.total === undefined) fields['Preference-Applied'] = 'count=estimated';
	}
	if (page.kind === 'cursor') {
		if (page.expiresAt !== undefined) fields['X-Pagination-Expires-At'] = String(page.expiresAt);
	} else {
		fields['X-Offset'] = String(page.offset);
		fields['X-Page'] = String(metadata.page);
		if (metadata.totalPages !== undefined) fields['X-Total-Pages'] = String(metadata.totalPages);
	}
	return mergeHeaders(fields);
}

/**
 * Render existing pagination links as one Link field.
 * Translate the application relation previous to the protocol relation prev.
 *
 * @internal
 */
export function linkHeader(links: PaginationLinks): string {
	return (['self', 'first', 'previous', 'next', 'last'] as const)
		.flatMap((relation) =>
			links[relation] === undefined
				? []
				: [`<${links[relation]}>; rel="${relation === 'previous' ? 'prev' : relation}"`]
		)
		.join(', ');
}

/**
 * Validate a handler-supplied pagination window before constructing links.
 * Snapshot item membership and check coordinates/counts; item values remain
 * borrowed until prepare() validates them against the declared response schema.
 *
 * @internal
 */
export function asPageWindow<Item = unknown>(value: unknown): PageWindow<Item> {
	recordCore.assert(value, 'pagination page window');
	const kind = value.kind;
	if (kind !== 'cursor' && kind !== 'offset') throw new TypeError('PageWindow.kind must be cursor or offset.');
	const limit = value.limit;
	if (!Number.isSafeInteger(limit) || (limit as number) < 1) {
		throw new TypeError('Paginated response bodies require a positive safe-integer limit.');
	}
	if (typeof value.hasMore !== 'boolean') {
		throw new TypeError('Paginated response bodies require a boolean hasMore value.');
	}
	const items = pageItems<Item>(value.items, limit as number);
	const total = optionalCount(value.total, 'total');
	const approximateTotal = optionalCount(value.approximateTotal, 'approximateTotal');

	if (kind === 'cursor') {
		const cursor = optionalCursor(value.cursor, 'cursor');
		const nextCursor = optionalCursor(value.nextCursor, 'nextCursor');
		const previousCursor = optionalCursor(value.previousCursor, 'previousCursor');
		const expiresAt = optionalInstant(value.expiresAt);
		return Object.freeze({
			kind,
			items,
			limit: limit as number,
			hasMore: value.hasMore,
			...(cursor === undefined ? {} : { cursor }),
			...(nextCursor === undefined ? {} : { nextCursor }),
			...(previousCursor === undefined ? {} : { previousCursor }),
			...(total === undefined ? {} : { total }),
			...(approximateTotal === undefined ? {} : { approximateTotal }),
			...(expiresAt === undefined ? {} : { expiresAt }),
		}) as CursorPageWindow<Item>;
	}

	const offset = value.offset;
	if (!Number.isSafeInteger(offset) || (offset as number) < 0) {
		throw new TypeError('Offset pages require a non-negative safe-integer offset.');
	}
	const source = value.source;
	if (source !== undefined && source !== 'offset' && source !== 'page') {
		throw new TypeError('Offset page source must be offset or page when provided.');
	}
	const authoredPage = value.page;
	if (authoredPage !== undefined && (!Number.isSafeInteger(authoredPage) || (authoredPage as number) < 1)) {
		throw new TypeError('Offset page number must be a positive safe integer when provided.');
	}
	const derivedPage = Math.floor((offset as number) / (limit as number)) + 1;
	if (authoredPage !== undefined && authoredPage !== derivedPage) {
		throw new TypeError(`Offset page number ${authoredPage} does not match offset ${offset} and limit ${limit}.`);
	}
	return Object.freeze({
		kind,
		items,
		offset: offset as number,
		limit: limit as number,
		hasMore: value.hasMore,
		...(source === undefined ? {} : { source }),
		...(authoredPage === undefined ? {} : { page: authoredPage as number }),
		...(total === undefined ? {} : { total }),
		...(approximateTotal === undefined ? {} : { approximateTotal }),
	}) as OffsetPageWindow<Item>;
}

/** Snapshot page-item membership without invoking accessor-backed or sparse array elements. @internal */
export function pageItems<Item>(value: unknown, limit: number): readonly Item[] {
	if (!Array.isArray(value)) throw new TypeError('Paginated response bodies require an items array.');
	if (value.length > limit) {
		throw new TypeError(`Paginated response items length ${value.length} exceeds limit ${limit}.`);
	}
	if (Object.getOwnPropertySymbols(value).length > 0) {
		throw new TypeError('Paginated response items must not contain symbol properties.');
	}
	const descriptors = Object.getOwnPropertyDescriptors(value);
	const keys = Object.keys(descriptors).filter((key) => key !== 'length');
	if (keys.length !== value.length) throw new TypeError('Paginated response items must be a dense data array.');
	const items: Item[] = [];
	for (let index = 0; index < value.length; index += 1) {
		const descriptor = descriptors[String(index)];
		if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) {
			throw new TypeError('Paginated response items must contain only enumerable data elements.');
		}
		items.push(descriptor.value as Item);
	}
	return Object.freeze(items);
}

/** Validate one optional exact pagination count. @internal */
export function optionalCount(value: unknown, name: string): number | undefined {
	if (value === undefined) return undefined;
	if (!Number.isSafeInteger(value) || (value as number) < 0) {
		throw new TypeError(`Pagination ${name} must be a non-negative safe integer.`);
	}
	return value as number;
}

/** Validate one opaque cursor without interpreting its contents. @internal */
export function optionalCursor(value: unknown, name: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== 'string' || value.length === 0) {
		throw new TypeError(`Pagination ${name} must be a non-empty string when provided.`);
	}
	return value;
}

/** Normalize a pagination expiry using the intrinsic Temporal Instant formatter when needed. @internal */
export function optionalInstant(value: unknown): string | undefined {
	return value === undefined ? undefined : instantString(value, 'Pagination expiresAt');
}

/** Format one Temporal Instant/string without invoking caller-owned coercion hooks. @internal */
export function instantString(value: unknown, name: string): string {
	if (typeof value === 'string') {
		if (value.length === 0) throw new TypeError(`${name} must be a non-empty instant string.`);
		return value;
	}
	try {
		return temporal.Instant.prototype.toString.call(value as Temporal.Instant);
	} catch {
		throw new TypeError(`${name} must be a Temporal.Instant or string.`);
	}
}

/** Normalize pagination query parameter names and reject aliases that would overwrite one another. @internal */
export function paginationParameters(parameters: Partial<PaginationParameters>): PaginationParameters {
	recordCore.assert(parameters, 'pagination parameters');
	const allowed = new Set<keyof PaginationParameters>(['cursor', 'limit', 'offset', 'page', 'perPage']);
	for (const key of Object.keys(parameters)) {
		if (!allowed.has(key as keyof PaginationParameters)) {
			throw new TypeError(`Unknown pagination parameter ${JSON.stringify(key)}.`);
		}
	}
	const result = Object.freeze(
		{
			cursor: parameterName(parameters.cursor ?? defaultParameters.cursor, 'cursor'),
			limit: parameterName(parameters.limit ?? defaultParameters.limit, 'limit'),
			offset: parameterName(parameters.offset ?? defaultParameters.offset, 'offset'),
			page: parameterName(parameters.page ?? defaultParameters.page, 'page'),
			perPage: parameterName(parameters.perPage ?? defaultParameters.perPage, 'perPage'),
		} satisfies PaginationParameters,
	);
	const names = Object.values(result);
	if (new Set(names).size !== names.length) throw new TypeError('Pagination parameter names must be distinct.');
	return result;
}

/** Validate one query parameter name used for generated pagination links. @internal */
export function parameterName(value: unknown, name: string): string {
	if (typeof value !== 'string' || value.length === 0) {
		throw new TypeError(`Pagination parameter ${name} must be a non-empty string.`);
	}
	return value;
}
