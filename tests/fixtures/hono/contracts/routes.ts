/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';
import { cases as group1 } from './routes-basic-get.ts';
import { cases as group2 } from './routes-regex-short.ts';
import { cases as group3 } from './routes-blog-entry.ts';
import { cases as group4 } from './routes-duplicate-param-parent.ts';
import { cases as group5 } from './routes-trailing-star-429.ts';
import { cases as group6 } from './routes-middle-star-539.ts';
import { cases as group7 } from './routes-prefix-647.ts';
import { cases as group8 } from './routes-regex-sibling.ts';
import { cases as group9 } from './routes-same-path.ts';
import { cases as group10 } from './routes-capture-1009.ts';

/** Ordered route registrations and expected matches from Hono. */
export const routerCases: readonly RouterCaseType[] = [
	...group1,
	...group2,
	...group3,
	...group4,
	...group5,
	...group6,
	...group7,
	...group8,
	...group9,
	...group10,
];
