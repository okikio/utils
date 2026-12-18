/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with router.basic-GET. Keep upstream execution order. */
export const cases: readonly RouterCaseType[] = [
	{
		'id': 'router.basic-GET',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 67,
			'title': 'GET, post hello',
		},
		'routes': [
			[
				'GET',
				'/hello',
				'get hello',
			],
			[
				'POST',
				'/hello',
				'post hello',
			],
			[
				'PURGE',
				'/hello',
				'purge hello',
			],
		],
		'method': 'GET',
		'path': '/hello',
		'expected': [
			{
				'handler': 'get hello',
				'params': {},
			},
		],
	},
	{
		'id': 'router.basic-POST',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 67,
			'title': 'GET, post hello',
		},
		'routes': [
			[
				'GET',
				'/hello',
				'get hello',
			],
			[
				'POST',
				'/hello',
				'post hello',
			],
			[
				'PURGE',
				'/hello',
				'purge hello',
			],
		],
		'method': 'POST',
		'path': '/hello',
		'expected': [
			{
				'handler': 'post hello',
				'params': {},
			},
		],
	},
	{
		'id': 'router.basic-PURGE',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 67,
			'title': 'GET, post hello',
		},
		'routes': [
			[
				'GET',
				'/hello',
				'get hello',
			],
			[
				'POST',
				'/hello',
				'post hello',
			],
			[
				'PURGE',
				'/hello',
				'purge hello',
			],
		],
		'method': 'PURGE',
		'path': '/hello',
		'expected': [
			{
				'handler': 'purge hello',
				'params': {},
			},
		],
	},
	{
		'id': 'router.basic-PUT',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 67,
			'title': 'GET, post hello',
		},
		'routes': [
			[
				'GET',
				'/hello',
				'get hello',
			],
			[
				'POST',
				'/hello',
				'post hello',
			],
			[
				'PURGE',
				'/hello',
				'purge hello',
			],
		],
		'method': 'PUT',
		'path': '/hello',
		'expected': [],
	},
	{
		'id': 'router.basic-miss',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 67,
			'title': 'GET, post hello',
		},
		'routes': [
			[
				'GET',
				'/hello',
				'get hello',
			],
			[
				'POST',
				'/hello',
				'post hello',
			],
			[
				'PURGE',
				'/hello',
				'purge hello',
			],
		],
		'method': 'GET',
		'path': '/',
		'expected': [],
	},
	{
		'id': 'router.reserved',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 85,
			'title': 'Reserved words and named parameter',
		},
		'routes': [
			[
				'GET',
				'/entry/:constructor',
				'get entry',
			],
		],
		'method': 'GET',
		'path': '/entry/123',
		'expected': [
			{
				'handler': 'get entry',
				'params': {
					'constructor': '123',
				},
			},
		],
	},
	{
		'id': 'router.reserved-wildcard',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 93,
			'title': 'Reserved words and wildcard',
		},
		'routes': [
			[
				'GET',
				'/wild/*/card',
				'get wildcard',
			],
		],
		'method': 'GET',
		'path': '/wild/constructor/card',
		'expected': [
			{
				'handler': 'get wildcard',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.reserved-optional',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 100,
			'title': 'Reserved words and optional named parameter',
		},
		'routes': [
			[
				'GET',
				'/api/animals/:constructor?',
				'animals',
			],
		],
		'method': 'GET',
		'path': '/api/animals',
		'expected': [
			{
				'handler': 'animals',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.named',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 110,
			'title': 'Named Param',
		},
		'routes': [
			[
				'GET',
				'/entry/:id',
				'get entry',
			],
		],
		'method': 'GET',
		'path': '/entry/123',
		'expected': [
			{
				'handler': 'get entry',
				'params': {
					'id': '123',
				},
			},
		],
	},
	{
		'id': 'router.named-miss',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 110,
			'title': 'Named Param',
		},
		'routes': [
			[
				'GET',
				'/entry/:id',
				'get entry',
			],
		],
		'method': 'GET',
		'path': '/entry-123',
		'expected': [],
	},
	{
		'id': 'router.wildcard',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 122,
			'title': 'Wildcard',
		},
		'routes': [
			[
				'GET',
				'/wild/*/card',
				'get wildcard',
			],
		],
		'method': 'GET',
		'path': '/wild/xxx/card',
		'expected': [
			{
				'handler': 'get wildcard',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.fallback-abc',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 129,
			'title': 'Default',
		},
		'routes': [
			[
				'GET',
				'/api/abc',
				'get api',
			],
			[
				'GET',
				'/api/*',
				'fallback',
			],
		],
		'method': 'GET',
		'path': '/api/abc',
		'expected': [
			{
				'handler': 'get api',
				'params': {},
			},
			{
				'handler': 'fallback',
				'params': {},
			},
		],
		'utilsExpected': [
			{
				'handler': 'get api',
				'params': {},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.fallback-def',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 129,
			'title': 'Default',
		},
		'routes': [
			[
				'GET',
				'/api/abc',
				'get api',
			],
			[
				'GET',
				'/api/*',
				'fallback',
			],
		],
		'method': 'GET',
		'path': '/api/def',
		'expected': [
			{
				'handler': 'fallback',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.regex-match',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 141,
			'title': 'Regexp',
		},
		'routes': [
			[
				'GET',
				'/post/:date{[0-9]+}/:title{[a-z]+}',
				'get post',
			],
		],
		'method': 'GET',
		'path': '/post/20210101/hello',
		'expected': [
			{
				'handler': 'get post',
				'params': {
					'date': '20210101',
					'title': 'hello',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
];
