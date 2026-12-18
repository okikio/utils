/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with router.regex-short. Keep upstream execution order. */
export const cases: readonly RouterCaseType[] = [
	{
		'id': 'router.regex-short',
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
		'path': '/post/onetwothree',
		'expected': [],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.regex-invalid',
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
		'path': '/post/123/123',
		'expected': [],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.catchall-missing',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 154,
			'title': 'Parameter with {.*} regexp',
		},
		'routes': [
			[
				'GET',
				'/files/:name{.*}',
				'file',
			],
		],
		'method': 'GET',
		'path': '/files',
		'expected': [],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.catchall-one',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 154,
			'title': 'Parameter with {.*} regexp',
		},
		'routes': [
			[
				'GET',
				'/files/:name{.*}',
				'file',
			],
		],
		'method': 'GET',
		'path': '/files/a',
		'expected': [
			{
				'handler': 'file',
				'params': {
					'name': 'a',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.catchall-many',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 154,
			'title': 'Parameter with {.*} regexp',
		},
		'routes': [
			[
				'GET',
				'/files/:name{.*}',
				'file',
			],
		],
		'method': 'GET',
		'path': '/files/a/b',
		'expected': [
			{
				'handler': 'file',
				'params': {
					'name': 'a/b',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.duplicate-wildcard-top',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 174,
			'title': '/*',
		},
		'routes': [
			[
				'GET',
				'/api/*',
				'auth middleware',
			],
			[
				'GET',
				'/api',
				'top',
			],
			[
				'GET',
				'/api/posts',
				'posts',
			],
			[
				'GET',
				'/api/*',
				'fallback',
			],
		],
		'method': 'GET',
		'path': '/api',
		'expected': [
			{
				'handler': 'auth middleware',
				'params': {},
			},
			{
				'handler': 'top',
				'params': {},
			},
			{
				'handler': 'fallback',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects duplicate route shapes instead of chaining matching route handlers.',
	},
	{
		'id': 'router.duplicate-wildcard-posts',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 174,
			'title': '/*',
		},
		'routes': [
			[
				'GET',
				'/api/*',
				'auth middleware',
			],
			[
				'GET',
				'/api',
				'top',
			],
			[
				'GET',
				'/api/posts',
				'posts',
			],
			[
				'GET',
				'/api/*',
				'fallback',
			],
		],
		'method': 'GET',
		'path': '/api/posts',
		'expected': [
			{
				'handler': 'auth middleware',
				'params': {},
			},
			{
				'handler': 'posts',
				'params': {},
			},
			{
				'handler': 'fallback',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects duplicate route shapes instead of chaining matching route handlers.',
	},
	{
		'id': 'router.order-before',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 194,
			'title': 'middleware -> handler',
		},
		'routes': [
			[
				'GET',
				'*',
				'bar',
			],
			[
				'GET',
				'/:type/:action',
				'foo',
			],
		],
		'method': 'GET',
		'path': '/posts/123',
		'expected': [
			{
				'handler': 'bar',
				'params': {},
			},
			{
				'handler': 'foo',
				'params': {
					'type': 'posts',
					'action': '123',
				},
			},
		],
		'utilsExpected': [
			{
				'handler': 'foo',
				'params': {
					'type': 'posts',
					'action': '123',
				},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.order-after',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 203,
			'title': 'handler -> fallback',
		},
		'routes': [
			[
				'GET',
				'/:type/:action',
				'foo',
			],
			[
				'GET',
				'*',
				'fallback',
			],
		],
		'method': 'GET',
		'path': '/posts/123',
		'expected': [
			{
				'handler': 'foo',
				'params': {
					'type': 'posts',
					'action': '123',
				},
			},
			{
				'handler': 'fallback',
				'params': {},
			},
		],
		'utilsExpected': [
			{
				'handler': 'foo',
				'params': {
					'type': 'posts',
					'action': '123',
				},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.blog-root',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 225,
			'title': 'GET /',
		},
		'routes': [
			[
				'ALL',
				'*',
				'middleware a',
			],
			[
				'GET',
				'*',
				'middleware b',
			],
			[
				'GET',
				'/entry',
				'get entries',
			],
			[
				'POST',
				'/entry/*',
				'middleware c',
			],
			[
				'POST',
				'/entry',
				'post entry',
			],
			[
				'GET',
				'/entry/:id',
				'get entry',
			],
			[
				'GET',
				'/entry/:id/comment/:comment_id',
				'get comment',
			],
		],
		'method': 'GET',
		'path': '/',
		'expected': [
			{
				'handler': 'middleware a',
				'params': {},
			},
			{
				'handler': 'middleware b',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. ALL is a Hono wildcard method, not a Utils method alias. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
];
