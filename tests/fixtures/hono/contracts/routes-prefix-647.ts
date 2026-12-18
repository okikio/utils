/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with router.prefix-647. Keep upstream execution order. */
export const cases: readonly RouterCaseType[] = [
	{
		'id': 'router.prefix-647',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 647,
			'title': 'GET /',
		},
		'routes': [
			[
				'ALL',
				'/long/prefix/*',
				'long-prefix',
			],
			[
				'ALL',
				'/long/*',
				'long',
			],
			[
				'GET',
				'*',
				'star1',
			],
			[
				'GET',
				'*',
				'star2',
			],
		],
		'method': 'GET',
		'path': '/',
		'expected': [
			{
				'handler': 'star1',
				'params': {},
			},
			{
				'handler': 'star2',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Repeated terminal route shapes are rejected by Utils; Hono retains each handler.',
	},
	{
		'id': 'router.prefix-654',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 654,
			'title': 'GET /long/prefix',
		},
		'routes': [
			[
				'ALL',
				'/long/prefix/*',
				'long-prefix',
			],
			[
				'ALL',
				'/long/*',
				'long',
			],
			[
				'GET',
				'*',
				'star1',
			],
			[
				'GET',
				'*',
				'star2',
			],
		],
		'method': 'GET',
		'path': '/long/prefix',
		'expected': [
			{
				'handler': 'long-prefix',
				'params': {},
			},
			{
				'handler': 'long',
				'params': {},
			},
			{
				'handler': 'star1',
				'params': {},
			},
			{
				'handler': 'star2',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Repeated terminal route shapes are rejected by Utils; Hono retains each handler.',
	},
	{
		'id': 'router.prefix-663',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 663,
			'title': 'GET /long/prefix/test',
		},
		'routes': [
			[
				'ALL',
				'/long/prefix/*',
				'long-prefix',
			],
			[
				'ALL',
				'/long/*',
				'long',
			],
			[
				'GET',
				'*',
				'star1',
			],
			[
				'GET',
				'*',
				'star2',
			],
		],
		'method': 'GET',
		'path': '/long/prefix/test',
		'expected': [
			{
				'handler': 'long-prefix',
				'params': {},
			},
			{
				'handler': 'long',
				'params': {},
			},
			{
				'handler': 'star1',
				'params': {},
			},
			{
				'handler': 'star2',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Repeated terminal route shapes are rejected by Utils; Hono retains each handler.',
	},
	{
		'id': 'router.slash-capture-679',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 679,
			'title': 'GET /js/main.js',
		},
		'routes': [
			[
				'GET',
				'/js/:filename{[a-z0-9/]+.js}',
				'any file',
			],
			[
				'GET',
				'/js/main.js',
				'main.js',
			],
		],
		'method': 'GET',
		'path': '/js/main.js',
		'expected': [
			{
				'handler': 'any file',
				'params': {
					'filename': 'main.js',
				},
			},
			{
				'handler': 'main.js',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.slash-capture-690',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 690,
			'title': 'GET /js/chunk/123.js',
		},
		'routes': [
			[
				'GET',
				'/js/:filename{[a-z0-9/]+.js}',
				'any file',
			],
		],
		'method': 'GET',
		'path': '/js/chunk/123.js',
		'expected': [
			{
				'handler': 'any file',
				'params': {
					'filename': 'chunk/123.js',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.slash-capture-697',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 697,
			'title': 'GET /js/chunk/nest/123.js',
		},
		'routes': [
			[
				'GET',
				'/js/:filename{[a-z0-9/]+.js}',
				'any file',
			],
		],
		'method': 'GET',
		'path': '/js/chunk/nest/123.js',
		'expected': [
			{
				'handler': 'any file',
				'params': {
					'filename': 'chunk/nest/123.js',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.directories-710',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 710,
			'title': 'GET /foo/bar/file.html',
		},
		'routes': [
			[
				'GET',
				'/:dirs{.+}/file.html',
				'file.html',
			],
		],
		'method': 'GET',
		'path': '/foo/bar/file.html',
		'expected': [
			{
				'handler': 'file.html',
				'params': {
					'dirs': 'foo/bar',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.directories-717',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 717,
			'title': 'GET /foo/bar/baz/file.html',
		},
		'routes': [
			[
				'GET',
				'/:dirs{.+}/file.html',
				'file.html',
			],
		],
		'method': 'GET',
		'path': '/foo/bar/baz/file.html',
		'expected': [
			{
				'handler': 'file.html',
				'params': {
					'dirs': 'foo/bar/baz',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.directories-724',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 724,
			'title': 'GET /a/b/c/d/file.html',
		},
		'routes': [
			[
				'GET',
				'/:dirs{.+}/file.html',
				'file.html',
			],
		],
		'method': 'GET',
		'path': '/a/b/c/d/file.html',
		'expected': [
			{
				'handler': 'file.html',
				'params': {
					'dirs': 'a/b/c/d',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.regex-middle-star',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 737,
			'title': 'GET /foo/bar/file.html',
		},
		'routes': [
			[
				'GET',
				'/:dir{[a-z]+}/*/file.html',
				'file.html',
			],
		],
		'method': 'GET',
		'path': '/foo/bar/file.html',
		'expected': [
			{
				'handler': 'file.html',
				'params': {
					'dir': 'foo',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.regex-empty-remainder',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 750,
			'title': 'GET /123',
		},
		'routes': [
			[
				'GET',
				'/:id{[0-9]+}/*',
				'regexp',
			],
		],
		'method': 'GET',
		'path': '/123',
		'expected': [
			{
				'handler': 'regexp',
				'params': {
					'id': '123',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
];
