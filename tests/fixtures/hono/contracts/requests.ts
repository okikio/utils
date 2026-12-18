/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RequestCaseType } from '#fixtures/hono/contracts/types.ts';
import { cases as group1 } from './requests-query.ts';
import { cases as group2 } from './requests-nonform-arraybuffer.ts';

/** Request parsing examples with expected observations from Hono. */
export const requestCases: readonly RequestCaseType[] = [...group1, ...group2];
