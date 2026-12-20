/** Authored pagination policy, parameter vocabulary and validated request windows. @module */

import type { DurationInput } from '@okikio/duration';

/** Cursor query parameter names. */
export interface CursorPaginationParameters {
	/** Public URL parameter name for the opaque cursor. */
	readonly cursor: string;
	/** Public URL parameter name for page size. */
	readonly limit: string;
}

/** Offset/page query parameter names. */
export interface OffsetPaginationParameters {
	/** Public URL parameter name for the zero-based offset. */
	readonly offset: string;
	/** Public URL parameter name for page size. */
	readonly limit: string;
	/** Public URL parameter name for the one-based page. */
	readonly page: string;
	/** Public URL parameter name for page size in page syntax. */
	readonly perPage: string;
}

/** Cursor pagination policy. */
export interface CursorPaginationDefinition {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'query-pagination';
	/** Pagination mode selected by this static policy. */
	readonly type: 'cursor';
	/** Page size used when the client omits it; must fall within the configured bounds. */
	readonly defaultLimit: number;
	/** Largest accepted page size, preventing an unbounded client read. */
	readonly maximumLimit: number;
	/** Smallest accepted page size. */
	readonly minimumLimit: number;
	/** Positive fixed cursor lifetime. Records, ISO text, and Temporal durations work; calendar years/months reject. */
	readonly ttl?: DurationInput;
	/** Explicit URL parameter names; defaults are resolved when the policy is authored. */
	readonly parameters: CursorPaginationParameters;
}

/** Offset pagination policy, including page-number syntax. */
export interface OffsetPaginationDefinition {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'query-pagination';
	/** Pagination mode selected by this static policy. */
	readonly type: 'offset';
	/** Page size used when the client omits it; must fall within the configured bounds. */
	readonly defaultLimit: number;
	/** Largest accepted page size, preventing an unbounded client read. */
	readonly maximumLimit: number;
	/** Smallest accepted page size. */
	readonly minimumLimit: number;
	/** Largest accepted offset; the provider still owns the cost of skipping rows. */
	readonly maximumOffset: number;
	/** Wire spelling emitted for default offset pagination: offset/limit or page/per_page. */
	readonly defaultStyle: 'offset' | 'page';
	/** Explicit URL parameter names; defaults are resolved when the policy is authored. */
	readonly parameters: OffsetPaginationParameters;
}

/** Explicitly supported pagination modes for one endpoint. */
export interface PaginationModesDefinition {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'query-pagination-modes';
	/** Pagination mode selected by this static policy. */
	readonly type: 'modes';
	/** Mode used when the request has no explicit pagination selector. */
	readonly default: 'cursor' | 'offset';
	/** Opaque cursor token; only its codec interprets or authenticates the payload. */
	readonly cursor?: CursorPaginationDefinition;
	/** Zero-based start of the requested result window. */
	readonly offset?: OffsetPaginationDefinition;
}

/** Supported pagination definitions. */
export type QueryPaginationDefinition =
	| CursorPaginationDefinition
	| OffsetPaginationDefinition
	| PaginationModesDefinition;

/** Input accepted by {@link cursor}. */
export interface CursorPaginationOptions {
	/** Page size used when the client omits it; must fall within the configured bounds. */
	readonly defaultLimit?: number;
	/** Largest accepted page size, preventing an unbounded client read. */
	readonly maximumLimit?: number;
	/** Smallest accepted page size. */
	readonly minimumLimit?: number;
	/** Positive fixed cursor lifetime. Records, ISO text, and Temporal durations work; calendar years/months reject. */
	readonly ttl?: DurationInput;
	/** Explicit URL parameter names; defaults are resolved when the policy is authored. */
	readonly parameters?: Partial<CursorPaginationParameters>;
}

/** Input accepted by {@link offset}. */
export interface OffsetPaginationOptions {
	/** Page size used when the client omits it; must fall within the configured bounds. */
	readonly defaultLimit?: number;
	/** Largest accepted page size, preventing an unbounded client read. */
	readonly maximumLimit?: number;
	/** Smallest accepted page size. */
	readonly minimumLimit?: number;
	/** Largest accepted offset; the provider still owns the cost of skipping rows. */
	readonly maximumOffset?: number;
	/** Wire spelling emitted for default offset pagination: offset/limit or page/per_page. */
	readonly defaultStyle?: 'offset' | 'page';
	/** Explicit URL parameter names; defaults are resolved when the policy is authored. */
	readonly parameters?: Partial<OffsetPaginationParameters>;
}

/** Input accepted by {@link pagination}. */
export interface PaginationModesOptions {
	/** Mode used when the request has no explicit pagination selector. */
	readonly default?: 'cursor' | 'offset';
	/** Opaque cursor token; only its codec interprets or authenticates the payload. */
	readonly cursor?: CursorPaginationDefinition;
	/** Zero-based start of the requested result window. */
	readonly offset?: OffsetPaginationDefinition;
}

/** Pagination parameter names exposed to server/response adapters. */
export interface QueryPaginationParameters {
	/** Public URL parameter name for the opaque cursor. */
	readonly cursor?: string;
	/** Public URL parameter name for page size. */
	readonly limit: string;
	/** Public URL parameter name for the zero-based offset. */
	readonly offset?: string;
	/** Public URL parameter name for the one-based page. */
	readonly page?: string;
	/** Public URL parameter name for page size in page syntax. */
	readonly perPage?: string;
}

/** Normalized cursor pagination request. */
export interface CursorPagination {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'cursor';
	/** Maximum requested items in this page, validated against the definition bounds. */
	readonly limit: number;
	/** Opaque cursor token; only its codec interprets or authenticates the payload. */
	readonly cursor?: string;
}

/** Normalized offset or page-number pagination request. */
export interface OffsetPagination {
	/** Stable discriminant used to recognize this query value. */
	readonly kind: 'offset';
	/** Maximum requested items in this page, validated against the definition bounds. */
	readonly limit: number;
	/** Zero-based start of the requested result window. */
	readonly offset: number;
	/** Authored offset or page spelling, retained for non-canonical encoding. */
	readonly source: 'offset' | 'page';
	/** One-based page number retained when the caller used page syntax. */
	readonly page?: number;
}
