import type { CleanupOutcome } from '@okikio/streams/reader';
import type { CsvDialectType } from './source.ts';

/** Delimiters supported by the CSV parser. */
export type CsvDelimiter = ',' | ';' | '	';

/** Byte decoding selected for the source file. */
export type CsvEncoding = 'utf-8' | 'utf-8-bom' | 'windows-1252';

/** Line-ending style observed after decoding. */
export type CsvLineEnding = 'crlf' | 'lf' | 'cr' | 'mixed' | 'none';

/** Supported warning codes emitted for recoverable input conditions. */
export type CsvDiagnosticCode =
	| 'blank-header'
	| 'duplicate-header'
	| 'header-only'
	| 'legacy-encoding'
	| 'preamble-skipped'
	| 'row-width-mismatch'
	| 'spreadsheet-formula';

/** Recoverable parser observation suitable for an import preview. */
export interface CsvDiagnostic {
	/** Stable machine-readable warning code. */
	code: CsvDiagnosticCode;
	/** Human-readable explanation. */
	message: string;
	/** One-based logical row when the warning belongs to a record. */
	row?: number;
	/** One-based column when the warning belongs to a field. */
	column?: number;
	/** Original header when one is available. */
	header?: string;
}

/** One normalized source column. */
export interface CsvColumn {
	/** Zero-based position in each row. */
	index: number;
	/** Original trimmed header, or a generated display label for a blank header. */
	name: string;
	/** Exact decoded header, including whitespace and blank/duplicate text. Older persisted parser snapshots may omit it. */
	rawHeader?: string;
	/** Stable unique key generated from the normalized header. */
	key: string;
	/** Normalized header used for matching. */
	normalizedName: string;
}

/** One logical data row after the selected header. */
export interface CsvRow {
	/** One-based logical record number from the CSV document. */
	row: number;
	/** Uncoerced source values. */
	values: readonly string[];
	/** Recoverable observations attached to this logical row. */
	diagnostics: readonly CsvDiagnostic[];
}

/** Structurally parsed CSV document before domain extraction. */
export interface CsvDocument {
	/** Complete structural framing. Retaining it does not imply byte-identical source output. */
	readonly dialect: CsvDialectType;
	/** Optional caller-supplied source name. */
	fileName?: string;
	/** Encoding used for byte decoding. */
	encoding: CsvEncoding;
	/** Selected delimiter. */
	delimiter: CsvDelimiter;
	/** Observed line-ending style. */
	lineEnding: CsvLineEnding;
	/** One-based logical row selected as the header. */
	headerRow: number;
	/** Parsed columns in source order. */
	columns: readonly CsvColumn[];
	/** Data rows after the header; blank records are included only when preserveBlankRows is enabled. */
	rows: readonly CsvRow[];
	/** Logical records skipped before the selected header. */
	preamble: readonly (readonly string[])[];
	/** Recoverable input observations. */
	diagnostics: readonly CsvDiagnostic[];
}

/** Caller-controlled parser behavior and safety limits. */
export interface CsvParseOptions {
	/** Optional source name included in the returned document. */
	fileName?: string;
	/** Reject known binary signatures and non-text controls; also bound header cells. @default false */
	textOnly?: boolean;
	/** Force a delimiter or use automatic dialect detection. @default 'auto' */
	delimiter?: CsvDelimiter | 'auto';
	/** Force a one-based header row or detect it automatically. @default 'auto' */
	headerRow?: number | 'auto';
	/** Force byte decoding or detect UTF-8 with a Windows-1252 fallback. @default 'auto' */
	encoding?: 'auto' | Exclude<CsvEncoding, 'utf-8-bom'>;
	/** Maximum accepted source bytes for `csv.parseBytes`. @default 67108864 */
	maximumBytes?: number;
	/** Maximum accepted decoded UTF-16 code units. @default 67108864 */
	maximumCharacters?: number;
	/** Maximum accepted data rows. @default 1000000 */
	maximumRows?: number;
	/** Maximum accepted source columns. @default 512 */
	maximumColumns?: number;
	/** Maximum accepted UTF-16 code units in one cell. @default 1000000 */
	maximumCellCharacters?: number;
	/** Maximum records inspected during automatic header selection. @default 25 */
	headerScanRows?: number;
	/** Keep all-empty logical data records as source occurrences. @default false */
	preserveBlankRows?: boolean;
}

/** Stable machine-readable parse failure codes. */
export type CsvParseErrorCode =
	| 'cell-too-large'
	| 'empty-file'
	| 'invalid-csv'
	| 'invalid-header-row'
	| 'missing-header'
	| 'source-too-large'
	| 'too-many-columns'
	| 'too-many-rows';

/** Stable unrecoverable parse error. */
export class CsvParseError extends Error {
	/** Machine-readable failure code. */
	readonly code: CsvParseErrorCode;
	/** One-based row related to the failure, when known. */
	readonly row?: number;
	/** One-based column related to the failure, when known. */
	readonly column?: number;

	/** Retain the stable rejection code and optional logical source position; preserve a host/parser cause when supplied. */
	constructor(
		code: CsvParseErrorCode,
		message: string,
		row?: number,
		column?: number,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = 'CsvParseError';
		this.code = code;
		if (row !== undefined) this.row = row;
		if (column !== undefined) this.column = column;
	}
}

/** Metadata resolved before streamed data rows are consumed. */
export interface CsvStreamMetadata {
	/** Optional caller-supplied source name. */
	fileName?: string;
	/** Encoding used to decode the byte stream. */
	encoding: CsvEncoding;
	/** Selected field delimiter. */
	delimiter: CsvDelimiter;
	/** One-based logical record selected as the header. */
	headerRow: number;
	/** Parsed columns in source order. */
	columns: readonly CsvColumn[];
	/** Logical records skipped before the selected header. */
	preamble: readonly (readonly string[])[];
	/** Recoverable observations discovered before row streaming begins. */
	diagnostics: readonly CsvDiagnostic[];
}

/** One-shot, backpressure-aware CSV document. */
export interface CsvStreamDocument extends CsvStreamMetadata, AsyncDisposable {
	/** Eventual original-byte-source cleanup, separate from prompt local reader release. */
	readonly cleanup: Promise<CleanupOutcome>;
	/** Complete framing after successful row EOF; undefined after early termination or failure. */
	readonly dialect: CsvDialectType | undefined;
	/**
	 * Logical data rows produced as the consumer requests them.
	 *
	 * The iterable is intentionally one-shot because replaying a network or file
	 * stream would require buffering the complete source.
	 */
	rows: AsyncIterable<CsvRow>;
}

/** Streaming parser behavior and bounded discovery limits. */
export interface CsvStreamOptions extends Omit<CsvParseOptions, 'maximumCharacters'> {
	/** Cancellation applies before the first discovery read and during row consumption. */
	readonly signal?: AbortSignal;
	/** Retain source cleanup even when parsing fails before a document can be returned. */
	readonly onCleanup?: (completion: Promise<CleanupOutcome>) => void;
	/** Maximum bytes read while detecting encoding and delimiter. @default 262144 */
	maximumPeekBytes?: number;
}
export type { CleanupOutcome } from '@okikio/streams/reader';
export type { ObjectReader } from '@okikio/schema/types';
export type { JsonReader } from '@okikio/schema';
export type { Output } from '@okikio/schema/types';
export type { Failure } from '@okikio/schema/types';
export type { Schema } from '@okikio/schema/types';
