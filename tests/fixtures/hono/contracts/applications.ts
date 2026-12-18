/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { ApplicationCaseType } from '#fixtures/hono/contracts/types.ts';
import { cases as group1 } from './applications-encoded-unicode.ts';
import { cases as group2 } from './applications-missing-one.ts';
import { cases as group3 } from './applications-head-get.ts';

/** Application behavior observed in the pinned Hono suite. */
export const applicationCases: readonly ApplicationCaseType[] = [...group1, ...group2, ...group3];
