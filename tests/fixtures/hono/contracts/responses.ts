/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { ResponseCaseType } from '#fixtures/hono/contracts/types.ts';
import { cases as group1 } from './responses-text.ts';
import { cases as group2 } from './responses-delete-appended.ts';
import { cases as group3 } from './responses-array-empty.ts';

/** Response construction examples and expected wire behavior. */
export const responseCases: readonly ResponseCaseType[] = [...group1, ...group2, ...group3];
