/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with router.duplicate-param-parent. Keep upstream execution order. */
export const cases: readonly RouterCaseType[] = [
	{
		'id': 'router.duplicate-param-parent',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 308,
			'title': 'parent',
		},
		'routes': [
			[
				'GET',
				'/:id/:action',
				'foo',
			],
			[
				'GET',
				'/posts/:id',
				'bar',
			],
		],
		'method': 'GET',
		'path': '/posts/get',
		'expected': [
			{
				'handler': 'foo',
				'params': {
					'id': 'posts',
					'action': 'get',
				},
			},
			{
				'handler': 'bar',
				'params': {
					'id': 'get',
				},
			},
		],
		'utilsExpected': [
			{
				'handler': 'bar',
				'params': {
					'id': 'get',
				},
			},
		],
		'difference':
			'Utils selects one route owner; Hono collects matching handlers in registration order. Utils chooses the more specific literal prefix.',
	},
	{
		'id': 'router.duplicate-param-child',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 320,
			'title': 'child',
		},
		'routes': [
			[
				'GET',
				'/posts/:id',
				'foo',
			],
			[
				'GET',
				'/:id/:action',
				'bar',
			],
		],
		'method': 'GET',
		'path': '/posts/get',
		'expected': [
			{
				'handler': 'foo',
				'params': {
					'id': 'get',
				},
			},
			{
				'handler': 'bar',
				'params': {
					'id': 'posts',
					'action': 'get',
				},
			},
		],
		'utilsExpected': [
			{
				'handler': 'foo',
				'params': {
					'id': 'get',
				},
			},
		],
		'difference': 'Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.page',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 334,
			'title': 'GET /page',
		},
		'routes': [
			[
				'GET',
				'/page',
				'page',
			],
			[
				'ALL',
				'*',
				'fallback',
			],
		],
		'method': 'GET',
		'path': '/page',
		'expected': [
			{
				'handler': 'page',
				'params': {},
			},
			{
				'handler': 'fallback',
				'params': {},
			},
		],
		'utilsExpected': [
			{
				'handler': 'page',
				'params': {},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. ALL is a Hono wildcard method, not a Utils method alias.',
	},
	{
		'id': 'router.star-root',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 355,
			'title': 'top',
		},
		'routes': [
			[
				'GET',
				'/',
				'/',
			],
			[
				'GET',
				'/*',
				'/*',
			],
			[
				'GET',
				'*',
				'*',
			],
			[
				'GET',
				'/x',
				'/x',
			],
			[
				'GET',
				'/x/*',
				'/x/*',
			],
		],
		'method': 'GET',
		'path': '/',
		'expected': [
			{
				'handler': '/',
				'params': {},
			},
			{
				'handler': '/*',
				'params': {},
			},
			{
				'handler': '*',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils normalizes * and /* to the same literal route and rejects duplicate ownership.',
	},
	{
		'id': 'router.star-child',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 363,
			'title': 'Under a certain path',
		},
		'routes': [
			[
				'GET',
				'/',
				'/',
			],
			[
				'GET',
				'/*',
				'/*',
			],
			[
				'GET',
				'*',
				'*',
			],
			[
				'GET',
				'/x',
				'/x',
			],
			[
				'GET',
				'/x/*',
				'/x/*',
			],
		],
		'method': 'GET',
		'path': '/x',
		'expected': [
			{
				'handler': '/*',
				'params': {},
			},
			{
				'handler': '*',
				'params': {},
			},
			{
				'handler': '/x',
				'params': {},
			},
			{
				'handler': '/x/*',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils normalizes * and /* to the same literal route and rejects duplicate ownership.',
	},
	{
		'id': 'router.suffix-378',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 378,
			'title': 'GET /assets',
		},
		'routes': [
			[
				'GET',
				'/assets*',
				'assets',
			],
		],
		'method': 'GET',
		'path': '/assets',
		'expected': [
			{
				'handler': 'assets',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.suffix-384',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 384,
			'title': 'GET /assets-v2',
		},
		'routes': [
			[
				'GET',
				'/assets*',
				'assets',
			],
		],
		'method': 'GET',
		'path': '/assets-v2',
		'expected': [
			{
				'handler': 'assets',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.suffix-390',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 390,
			'title': 'GET /assets/app.js',
		},
		'routes': [
			[
				'GET',
				'/assets*',
				'assets',
			],
		],
		'method': 'GET',
		'path': '/assets/app.js',
		'expected': [
			{
				'handler': 'assets',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.suffix-396',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 396,
			'title': 'GET /asset',
		},
		'routes': [
			[
				'GET',
				'/assets*',
				'assets',
			],
		],
		'method': 'GET',
		'path': '/asset',
		'expected': [],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.trailing-star-417',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 417,
			'title': 'GET /path',
		},
		'routes': [
			[
				'GET',
				'/path/*',
				'path',
			],
		],
		'method': 'GET',
		'path': '/path',
		'expected': [
			{
				'handler': 'path',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.trailing-star-423',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 423,
			'title': 'GET /path/to/file',
		},
		'routes': [
			[
				'GET',
				'/path/*',
				'path',
			],
		],
		'method': 'GET',
		'path': '/path/to/file',
		'expected': [
			{
				'handler': 'path',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
];
