/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with router.same-path. Keep upstream execution order. */
export const cases: readonly RouterCaseType[] = [
	{
		'id': 'router.same-path',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 887,
			'title': 'GET /hey',
		},
		'routes': [
			[
				'GET',
				'/hey',
				'Middleware A',
			],
			[
				'GET',
				'/hey',
				'Middleware B',
			],
		],
		'method': 'GET',
		'path': '/hey',
		'expected': [
			{
				'handler': 'Middleware A',
				'params': {},
			},
			{
				'handler': 'Middleware B',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Duplicate Utils route ownership is rejected; use explicit middleware composition.',
	},
	{
		'id': 'router.hostname-900',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 900,
			'title': 'GET www1.example.com/hello',
		},
		'routes': [
			[
				'GET',
				'www1.example.com/hello',
				'www1',
			],
			[
				'GET',
				'www2.example.com/hello',
				'www2',
			],
		],
		'method': 'GET',
		'path': 'www1.example.com/hello',
		'expected': [
			{
				'handler': 'www1',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono raw routers can match hostname-prefixed keys; Utils expects pathname keys.',
	},
	{
		'id': 'router.hostname-905',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 905,
			'title': 'GET www2.example.com/hello',
		},
		'routes': [
			[
				'GET',
				'www1.example.com/hello',
				'www1',
			],
			[
				'GET',
				'www2.example.com/hello',
				'www2',
			],
		],
		'method': 'GET',
		'path': 'www2.example.com/hello',
		'expected': [
			{
				'handler': 'www2',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'Hono raw routers can match hostname-prefixed keys; Utils expects pathname keys.',
	},
	{
		'id': 'router.hostname-910',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 910,
			'title': 'GET /hello',
		},
		'routes': [
			[
				'GET',
				'www1.example.com/hello',
				'www1',
			],
			[
				'GET',
				'www2.example.com/hello',
				'www2',
			],
		],
		'method': 'GET',
		'path': '/hello',
		'expected': [],
		'utilsExpected': [],
		'difference': 'Hono raw routers can match hostname-prefixed keys; Utils expects pathname keys.',
	},
	{
		'id': 'router.all-static',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 922,
			'title': 'get /foo',
		},
		'routes': [
			[
				'ALL',
				'/foo',
				'foo',
			],
			[
				'GET',
				'/bar',
				'bar',
			],
		],
		'method': 'GET',
		'path': '/foo',
		'expected': [
			{
				'handler': 'foo',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'ALL is a Hono wildcard method, not a Utils method alias.',
	},
	{
		'id': 'router.all-star',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 934,
			'title': 'Should return /x and star',
		},
		'routes': [
			[
				'ALL',
				'/x',
				'/x',
			],
			[
				'GET',
				'*',
				'star',
			],
		],
		'method': 'GET',
		'path': '/x',
		'expected': [
			{
				'handler': '/x',
				'params': {},
			},
			{
				'handler': 'star',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference':
			'ALL is a Hono wildcard method, not a Utils method alias. Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.many-star',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 950,
			'title': 'Should return /x and star',
		},
		'routes': [
			[
				'GET',
				'*',
				'star1',
			],
			[
				'ALL',
				'/x',
				'/x',
			],
			[
				'GET',
				'*',
				'star2',
			],
			[
				'GET',
				'*',
				'star3',
			],
		],
		'method': 'GET',
		'path': '/x',
		'expected': [
			{
				'handler': 'star1',
				'params': {},
			},
			{
				'handler': '/x',
				'params': {},
			},
			{
				'handler': 'star2',
				'params': {},
			},
			{
				'handler': 'star3',
				'params': {},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference':
			'Utils selects one route owner; Hono collects matching handlers in registration order. Duplicate Utils route ownership is rejected.',
	},
	{
		'id': 'router.mixed-star',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 969,
			'title': 'Should return star1, star2, and bar',
		},
		'routes': [
			[
				'GET',
				'/y/*',
				'star1',
			],
			[
				'GET',
				'/y/a',
				'a',
			],
			[
				'ALL',
				'/y/b/*',
				'star2',
			],
			[
				'GET',
				'/y/b/bar',
				'bar',
			],
		],
		'method': 'GET',
		'path': '/y/b/bar',
		'expected': [
			{
				'handler': 'star1',
				'params': {},
			},
			{
				'handler': 'star2',
				'params': {},
			},
			{
				'handler': 'bar',
				'params': {},
			},
		],
		'utilsExpected': [
			{
				'handler': 'bar',
				'params': {},
			},
		],
		'difference':
			'Utils selects one route owner; Hono collects matching handlers in registration order. Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal.',
	},
	{
		'id': 'router.all-many-star',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 987,
			'title': 'Should return wildcard, star2 and bar',
		},
		'routes': [
			[
				'ALL',
				'*',
				'wildcard',
			],
			[
				'ALL',
				'/a/*',
				'star1',
			],
			[
				'GET',
				'/a/foo',
				'foo',
			],
			[
				'ALL',
				'/b/*',
				'star2',
			],
			[
				'GET',
				'/b/bar',
				'bar',
			],
		],
		'method': 'GET',
		'path': '/b/bar',
		'expected': [
			{
				'handler': 'wildcard',
				'params': {},
			},
			{
				'handler': 'star2',
				'params': {},
			},
			{
				'handler': 'bar',
				'params': {},
			},
		],
		'utilsExpected': [
			{
				'handler': 'bar',
				'params': {},
			},
		],
		'difference':
			'Utils selects one route owner; Hono collects matching handlers in registration order. Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. ALL is a Hono wildcard method, not a Utils method alias.',
	},
	{
		'id': 'router.capture-1002',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1002,
			'title': 'GET /foo/bar',
		},
		'routes': [
			[
				'get',
				'/foo/:capture{(bar|baz)}',
				'ok',
			],
		],
		'method': 'get',
		'path': '/foo/bar',
		'expected': [
			{
				'handler': 'ok',
				'params': {
					'capture': 'bar',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
];
