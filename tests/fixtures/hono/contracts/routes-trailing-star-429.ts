/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with router.trailing-star-429. Keep upstream execution order. */
export const cases: readonly RouterCaseType[] = [
	{
		'id': 'router.trailing-star-429',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 429,
			'title': 'GET /pathfoo',
		},
		'routes': [
			[
				'GET',
				'/path/*',
				'path',
			],
		],
		'method': 'GET',
		'path': '/pathfoo',
		'expected': [],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.label-star-441',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 441,
			'title': 'GET /abc',
		},
		'routes': [
			[
				'GET',
				'/:name/*',
				'middleware',
			],
			[
				'GET',
				'/:id',
				'handler',
			],
		],
		'method': 'GET',
		'path': '/abc',
		'expected': [
			{
				'handler': 'middleware',
				'params': {
					'name': 'abc',
				},
			},
			{
				'handler': 'handler',
				'params': {
					'id': 'abc',
				},
			},
		],
		'utilsExpected': [
			{
				'handler': 'handler',
				'params': {
					'id': 'abc',
				},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.label-star-448',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 448,
			'title': 'GET /abc/sub',
		},
		'routes': [
			[
				'GET',
				'/:name/*',
				'middleware',
			],
			[
				'GET',
				'/:id',
				'handler',
			],
		],
		'method': 'GET',
		'path': '/abc/sub',
		'expected': [
			{
				'handler': 'middleware',
				'params': {
					'name': 'abc',
				},
			},
		],
		'utilsExpected': [],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.pattern-star-460',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 460,
			'title': 'GET /abc',
		},
		'routes': [
			[
				'GET',
				'/:name{[a-z]+}/*',
				'middleware',
			],
			[
				'GET',
				'/:id{[a-z]+}',
				'handler',
			],
		],
		'method': 'GET',
		'path': '/abc',
		'expected': [
			{
				'handler': 'middleware',
				'params': {
					'name': 'abc',
				},
			},
			{
				'handler': 'handler',
				'params': {
					'id': 'abc',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.pattern-star-467',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 467,
			'title': 'GET /reverse/abc in reverse registration order',
		},
		'routes': [
			[
				'GET',
				'/reverse/:id{[a-z]+}',
				'handler',
			],
			[
				'GET',
				'/reverse/:name{[a-z]+}/*',
				'middleware',
			],
		],
		'method': 'GET',
		'path': '/reverse/abc',
		'expected': [
			{
				'handler': 'handler',
				'params': {
					'id': 'abc',
				},
			},
			{
				'handler': 'middleware',
				'params': {
					'name': 'abc',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.pattern-star-475',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 475,
			'title': 'POST /all/abc with ALL middleware',
		},
		'routes': [
			[
				'ALL',
				'/all/:name{[a-z]+}/*',
				'middleware',
			],
			[
				'POST',
				'/all/:id{[a-z]+}',
				'handler',
			],
		],
		'method': 'POST',
		'path': '/all/abc',
		'expected': [
			{
				'handler': 'middleware',
				'params': {
					'name': 'abc',
				},
			},
			{
				'handler': 'handler',
				'params': {
					'id': 'abc',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.pattern-star-483',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 483,
			'title': 'GET /posts/2024/comments with nested braces',
		},
		'routes': [
			[
				'GET',
				'/posts/:year{[0-9]{4}}/*',
				'middleware',
			],
			[
				'GET',
				'/posts/:yr{[0-9]{4}}/comments',
				'handler',
			],
		],
		'method': 'GET',
		'path': '/posts/2024/comments',
		'expected': [
			{
				'handler': 'middleware',
				'params': {
					'year': '2024',
				},
			},
			{
				'handler': 'handler',
				'params': {
					'yr': '2024',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.pattern-star-494',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 494,
			'title': 'GET /files/foo/detail with regexp meta characters',
		},
		'routes': [
			[
				'GET',
				'/files/:kind{(?:foo|bar)}/*',
				'middleware',
			],
			[
				'GET',
				'/files/:type{(?:foo|bar)}/detail',
				'handler',
			],
		],
		'method': 'GET',
		'path': '/files/foo/detail',
		'expected': [
			{
				'handler': 'middleware',
				'params': {
					'kind': 'foo',
				},
			},
			{
				'handler': 'handler',
				'params': {
					'type': 'foo',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.pattern-star-505',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 505,
			'title': 'GET /user/123/profile with the default pattern',
		},
		'routes': [
			[
				'GET',
				'/user/:userId{[^/]+}/*',
				'middleware',
			],
			[
				'GET',
				'/user/:id/profile',
				'handler',
			],
		],
		'method': 'GET',
		'path': '/user/123/profile',
		'expected': [
			{
				'handler': 'middleware',
				'params': {
					'userId': '123',
				},
			},
			{
				'handler': 'handler',
				'params': {
					'id': '123',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.pattern-star-516',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 516,
			'title': 'GET /user/123/profile with the default pattern in reverse registration order',
		},
		'routes': [
			[
				'GET',
				'/user/:id/profile',
				'handler',
			],
			[
				'GET',
				'/user/:userId{[^/]+}/*',
				'middleware',
			],
		],
		'method': 'GET',
		'path': '/user/123/profile',
		'expected': [
			{
				'handler': 'handler',
				'params': {
					'id': '123',
				},
			},
			{
				'handler': 'middleware',
				'params': {
					'userId': '123',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.middle-star-533',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 533,
			'title': 'GET /a/x/b',
		},
		'routes': [
			[
				'GET',
				'/a/*/b/*',
				'b',
			],
		],
		'method': 'GET',
		'path': '/a/x/b',
		'expected': [
			{
				'handler': 'b',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
];
