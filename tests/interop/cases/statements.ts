/** Statements: writes, reads, triggers, upserts, CTEs, JSON, keysets, functions and transactions. @module */
import type { CaseType } from './types.ts';
import { cases as values } from './statements-values-round-trip.ts';
import { cases as transactions } from './statements-transactions.ts';

/** Ordered SQL operations and their expected database effects. */
export const statements: readonly CaseType[] = [...values, ...transactions];
