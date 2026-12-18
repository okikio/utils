/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with router.capture-1009. Keep upstream execution order. */
export const cases: readonly RouterCaseType[] = [
	{
		'id': 'router.capture-1009',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1009,
			'title': 'GET /foo/baz',
		},
		'routes': [
			[
				'get',
				'/foo/:capture{(bar|baz)}',
				'ok',
			],
		],
		'method': 'get',
		'path': '/foo/baz',
		'expected': [
			{
				'handler': 'ok',
				'params': {
					'capture': 'baz',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.capture-1016',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1016,
			'title': 'GET /foo/qux',
		},
		'routes': [
			[
				'get',
				'/foo/:capture{(bar|baz)}',
				'ok',
			],
		],
		'method': 'get',
		'path': '/foo/qux',
		'expected': [],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.capture-1027',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1027,
			'title': 'GET /foo/bar',
		},
		'routes': [
			[
				'get',
				'/foo/:capture{(?:bar|baz)}',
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
	{
		'id': 'router.capture-1034',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1034,
			'title': 'GET /foo/baz',
		},
		'routes': [
			[
				'get',
				'/foo/:capture{(?:bar|baz)}',
				'ok',
			],
		],
		'method': 'get',
		'path': '/foo/baz',
		'expected': [
			{
				'handler': 'ok',
				'params': {
					'capture': 'baz',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.capture-1041',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1041,
			'title': 'GET /foo/qux',
		},
		'routes': [
			[
				'get',
				'/foo/:capture{(?:bar|baz)}',
				'ok',
			],
		],
		'method': 'get',
		'path': '/foo/qux',
		'expected': [],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.capture-1052',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1052,
			'title': 'GET /foo/bar',
		},
		'routes': [
			[
				'get',
				'/foo/:capture{ba(?:r|z)}',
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
	{
		'id': 'router.capture-1059',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1059,
			'title': 'GET /foo/baz',
		},
		'routes': [
			[
				'get',
				'/foo/:capture{ba(?:r|z)}',
				'ok',
			],
		],
		'method': 'get',
		'path': '/foo/baz',
		'expected': [
			{
				'handler': 'ok',
				'params': {
					'capture': 'baz',
				},
			},
		],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.capture-1066',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1066,
			'title': 'GET /foo/qux',
		},
		'routes': [
			[
				'get',
				'/foo/:capture{ba(?:r|z)}',
				'ok',
			],
		],
		'method': 'get',
		'path': '/foo/qux',
		'expected': [],
		'utilsExpected': 'registration-rejected',
		'difference': 'Utils rejects regular-expression or optional parameter syntax during route preparation.',
	},
	{
		'id': 'router.complex-capture',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1073,
			'title': 'GET request',
		},
		'routes': [
			[
				'get',
				'/foo/:capture{ba(r|z)}',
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
	{
		'id': 'router.unknown-1089',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1089,
			'title': 'UNKNOWN_METHOD /',
		},
		'routes': [
			[
				'GET',
				'/',
				'index',
			],
			[
				'ALL',
				'/all',
				'all',
			],
		],
		'method': 'UNKNOWN_METHOD',
		'path': '/',
		'expected': [],
		'utilsExpected': [],
		'difference': 'ALL is a Hono wildcard method, not a Utils method alias.',
	},
	{
		'id': 'router.unknown-1094',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 1094,
			'title': 'UNKNOWN_METHOD /all',
		},
		'routes': [
			[
				'GET',
				'/',
				'index',
			],
			[
				'ALL',
				'/all',
				'all',
			],
		],
		'method': 'UNKNOWN_METHOD',
		'path': '/all',
		'expected': [
			{
				'handler': 'all',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference': 'ALL is a Hono wildcard method, not a Utils method alias.',
	},
	{
		'id': 'router.suffix-order-0',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 401,
			'title': 'associates %s before %s',
		},
		'routes': [
			[
				'POST',
				'/assets*',
				'/assets*',
			],
			[
				'POST',
				'/assets/app.js',
				'/assets/app.js',
			],
		],
		'method': 'POST',
		'path': '/assets/app.js',
		'expected': [
			{
				'handler': '/assets*',
				'params': {},
			},
			{
				'handler': '/assets/app.js',
				'params': {},
			},
		],
		'utilsExpected': [
			{
				'handler': '/assets/app.js',
				'params': {},
			},
		],
		'difference':
			'Hono collects both wildcard and static matches in registration order. Utils selects the static owner and treats star as a literal.',
	},
	{
		'id': 'router.suffix-order-1',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 401,
			'title': 'associates %s before %s',
		},
		'routes': [
			[
				'POST',
				'/assets/app.js',
				'/assets/app.js',
			],
			[
				'POST',
				'/assets*',
				'/assets*',
			],
		],
		'method': 'POST',
		'path': '/assets/app.js',
		'expected': [
			{
				'handler': '/assets/app.js',
				'params': {},
			},
			{
				'handler': '/assets*',
				'params': {},
			},
		],
		'utilsExpected': [
			{
				'handler': '/assets/app.js',
				'params': {},
			},
		],
		'difference':
			'Hono collects both wildcard and static matches in registration order. Utils selects the static owner and treats star as a literal.',
	},
];
