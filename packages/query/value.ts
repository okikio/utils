/**
 * Copy and identify portable query values for grouping, caching and comparisons.
 * Types, array order and literal object keys survive the same bounded encoding
 * used by URL operands. A key is deterministic data, not a cryptographic digest.
 * @module
 */
export { copyValue, encodeValue as valueKey } from './url/value.ts';
export type { QueryValueLimits } from './url/value.ts';
