/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with router.middle-star-539. Keep upstream execution order. */
export const cases: readonly RouterCaseType[] = [
	{
		'id': 'router.middle-star-539',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 539,
			'title': 'GET /a/x/b/c',
		},
		'routes': [
			[
				'GET',
				'/a/*/b/*',
				'b',
			],
		],
		'method': 'GET',
		'path': '/a/x/b/c',
		'expected': [
			{
				'handler': 'b',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.middle-star-545',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 545,
			'title': 'GET /a/x/bz',
		},
		'routes': [
			[
				'GET',
				'/a/*/b/*',
				'b',
			],
		],
		'method': 'GET',
		'path': '/a/x/bz',
		'expected': [],
		'utilsExpected': [],
		'difference': 'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.optional-557',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 557,
			'title': 'GET /api/animals/dog',
		},
		'routes': [
			[
				'GET',
				'/api/animals/:type?',
				'animals',
			],
			[
				'GET',
				'/v1/:version?/:platform?',
				'result',
			],
		],
		'method': 'GET',
		'path': '/api/animals/dog',
		'expected': [
			{
				'handler': 'animals',
				'params': {
					'type': 'dog',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.optional-563',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 563,
			'title': 'GET /api/animals',
		},
		'routes': [
			[
				'GET',
				'/api/animals/:type?',
				'animals',
			],
			[
				'GET',
				'/v1/:version?/:platform?',
				'result',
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
		'id': 'router.optional-569',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 569,
			'title': 'GET /v1/123/abc',
		},
		'routes': [
			[
				'GET',
				'/api/animals/:type?',
				'animals',
			],
			[
				'GET',
				'/v1/:version?/:platform?',
				'result',
			],
		],
		'method': 'GET',
		'path': '/v1/123/abc',
		'expected': [
			{
				'handler': 'result',
				'params': {
					'version': '123',
					'platform': 'abc',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.optional-576',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 576,
			'title': 'GET /v1/123',
		},
		'routes': [
			[
				'GET',
				'/api/animals/:type?',
				'animals',
			],
			[
				'GET',
				'/v1/:version?/:platform?',
				'result',
			],
		],
		'method': 'GET',
		'path': '/v1/123',
		'expected': [
			{
				'handler': 'result',
				'params': {
					'version': '123',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.optional-583',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 583,
			'title': 'GET /v1',
		},
		'routes': [
			[
				'GET',
				'/api/animals/:type?',
				'animals',
			],
			[
				'GET',
				'/v1/:version?/:platform?',
				'result',
			],
		],
		'method': 'GET',
		'path': '/v1',
		'expected': [
			{
				'handler': 'result',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.all',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 598,
			'title': 'GET, all hello',
		},
		'routes': [
			[
				'GET',
				'/hello',
				'get hello',
			],
			[
				'ALL',
				'/all',
				'get all',
			],
		],
		'method': 'GET',
		'path': '/all',
		'expected': [
			{
				'handler': 'get all',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'ALL is a Hono wildcard method, not a Utils method alias.',
	},
	{
		'id': 'router.prefix-613',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 613,
			'title': 'GET /',
		},
		'routes': [
			[
				'GET',
				'/long/prefix/*',
				'long-prefix',
			],
			[
				'GET',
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
		'id': 'router.prefix-620',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 620,
			'title': 'GET /long/prefix',
		},
		'routes': [
			[
				'GET',
				'/long/prefix/*',
				'long-prefix',
			],
			[
				'GET',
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
		'id': 'router.prefix-629',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 629,
			'title': 'GET /long/prefix/test',
		},
		'routes': [
			[
				'GET',
				'/long/prefix/*',
				'long-prefix',
			],
			[
				'GET',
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
];
