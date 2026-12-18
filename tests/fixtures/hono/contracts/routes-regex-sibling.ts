/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with router.regex-sibling. Keep upstream execution order. */
export const cases: readonly RouterCaseType[] = [
	{
		'id': 'router.regex-sibling',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 764,
			'title': 'GET /regex-abc/123/ghi',
		},
		'routes': [
			[
				'GET',
				'/regex-abc/:id{[0-9]+}/*',
				'middleware',
			],
			[
				'GET',
				'/regex-abc/:id{[0-9]+}/def',
				'regexp',
			],
		],
		'method': 'GET',
		'path': '/regex-abc/123/ghi',
		'expected': [
			{
				'handler': 'middleware',
				'params': {
					'id': '123',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.complex-directory-779',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 779,
			'title': 'GET /part1/middle-b/latest',
		},
		'routes': [
			[
				'GET',
				'/:first{.+}/middle-a/:reference?',
				'1',
			],
			[
				'GET',
				'/:first{.+}/middle-b/end-c/:uuid',
				'2',
			],
			[
				'GET',
				'/:first{.+}/middle-b/:digest',
				'3',
			],
		],
		'method': 'GET',
		'path': '/part1/middle-b/latest',
		'expected': [
			{
				'handler': '3',
				'params': {
					'first': 'part1',
					'digest': 'latest',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.complex-directory-787',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 787,
			'title': 'GET /part1/middle-b/end-c/latest',
		},
		'routes': [
			[
				'GET',
				'/:first{.+}/middle-a/:reference?',
				'1',
			],
			[
				'GET',
				'/:first{.+}/middle-b/end-c/:uuid',
				'2',
			],
			[
				'GET',
				'/:first{.+}/middle-b/:digest',
				'3',
			],
		],
		'method': 'GET',
		'path': '/part1/middle-b/end-c/latest',
		'expected': [
			{
				'handler': '2',
				'params': {
					'first': 'part1',
					'uuid': 'latest',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.directory-optional-801',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 801,
			'title': 'GET /foo/bar/contents',
		},
		'routes': [
			[
				'GET',
				'/:prefix{.+}/contents/:id?',
				'contents',
			],
		],
		'method': 'GET',
		'path': '/foo/bar/contents',
		'expected': [
			{
				'handler': 'contents',
				'params': {
					'prefix': 'foo/bar',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.directory-optional-809',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 809,
			'title': 'GET /foo/bar/contents/123',
		},
		'routes': [
			[
				'GET',
				'/:prefix{.+}/contents/:id?',
				'contents',
			],
		],
		'method': 'GET',
		'path': '/foo/bar/contents/123',
		'expected': [
			{
				'handler': 'contents',
				'params': {
					'prefix': 'foo/bar',
					'id': '123',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.punctuation-826',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 826,
			'title': 'GET /$/hono',
		},
		'routes': [
			[
				'ALL',
				'/$/*',
				'middleware $',
			],
			[
				'GET',
				'/$/:name',
				'get $ name',
			],
			[
				'ALL',
				'/()/*',
				'middleware ()',
			],
			[
				'GET',
				'/()/:name',
				'get () name',
			],
		],
		'method': 'GET',
		'path': '/$/hono',
		'expected': [
			{
				'handler': 'middleware $',
				'params': {},
			},
			{
				'handler': 'get $ name',
				'params': {
					'name': 'hono',
				},
			},
		],
		'utilsExpected': [
			{
				'handler': 'get $ name',
				'params': {
					'name': 'hono',
				},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. ALL is a Hono wildcard method, not a Utils method alias.',
	},
	{
		'id': 'router.punctuation-835',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 835,
			'title': 'GET /()/hono',
		},
		'routes': [
			[
				'ALL',
				'/$/*',
				'middleware $',
			],
			[
				'GET',
				'/$/:name',
				'get $ name',
			],
			[
				'ALL',
				'/()/*',
				'middleware ()',
			],
			[
				'GET',
				'/()/:name',
				'get () name',
			],
		],
		'method': 'GET',
		'path': '/()/hono',
		'expected': [
			{
				'handler': 'middleware ()',
				'params': {},
			},
			{
				'handler': 'get () name',
				'params': {
					'name': 'hono',
				},
			},
		],
		'utilsExpected': [
			{
				'handler': 'get () name',
				'params': {
					'name': 'hono',
				},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. ALL is a Hono wildcard method, not a Utils method alias.',
	},
	{
		'id': 'router.rest-851',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 851,
			'title': 'GET /users/hono',
		},
		'routes': [
			[
				'GET',
				'/users/:username{[a-z]+}',
				'profile',
			],
			[
				'GET',
				'/users/:username{[a-z]+}/posts',
				'posts',
			],
		],
		'method': 'GET',
		'path': '/users/hono',
		'expected': [
			{
				'handler': 'profile',
				'params': {
					'username': 'hono',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.rest-857',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 857,
			'title': 'GET /users/hono/posts',
		},
		'routes': [
			[
				'GET',
				'/users/:username{[a-z]+}',
				'profile',
			],
			[
				'GET',
				'/users/:username{[a-z]+}/posts',
				'posts',
			],
		],
		'method': 'GET',
		'path': '/users/hono/posts',
		'expected': [
			{
				'handler': 'posts',
				'params': {
					'username': 'hono',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.slash-870',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 870,
			'title': 'GET /book',
		},
		'routes': [
			[
				'GET',
				'/book',
				'GET /book',
			],
			[
				'GET',
				'/book/:id',
				'GET /book/:id',
			],
		],
		'method': 'GET',
		'path': '/book',
		'expected': [
			{
				'handler': 'GET /book',
				'params': {},
			},
		],
	},
	{
		'id': 'router.slash-875',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 875,
			'title': 'GET /book/',
		},
		'routes': [
			[
				'GET',
				'/book',
				'GET /book',
			],
			[
				'GET',
				'/book/:id',
				'GET /book/:id',
			],
		],
		'method': 'GET',
		'path': '/book/',
		'expected': [],
	},
];
