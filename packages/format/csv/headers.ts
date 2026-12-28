import type { CsvColumn, CsvDocument } from './types.ts';

/** Find a required column by its unique parsed key before processing rows.
 * Works on buffered and streaming headers. Missing keys fail before any row is read.
 * Use columns.find instead if the field is optional. */
export function column(document: Pick<CsvDocument, 'columns'>, key: string): CsvColumn {
	const found = document.columns.find((column) => column.key === key);
	if (!found) throw new RangeError('Missing CSV column: ' + key);
	return found;
}

/** Normalize one source header into a stable matching/key form. */
export function normalizeHeader(header: string): string {
	if (typeof header !== 'string') throw new TypeError('header must be a string.');
	return header
		.replace(/^\ufeff/, '')
		.normalize('NFKC')
		.trim()
		.replace(/([a-z\d])([A-Z])/g, '$1 $2')
		.toLowerCase()
		.replace(/[\u2010-\u2015]/g, '-')
		.replace(/[*:]/g, ' ')
		.replace(/[_./\\()[\]-]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}
