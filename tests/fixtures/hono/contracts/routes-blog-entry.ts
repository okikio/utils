/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RouterCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with router.blog-entry. Keep upstream execution order. */
export const cases: readonly RouterCaseType[] = [
	{
		'id': 'router.blog-entry',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 231,
			'title': 'GET /entry/123',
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
		'path': '/entry/123',
		'expected': [
			{
				'handler': 'middleware a',
				'params': {},
			},
			{
				'handler': 'middleware b',
				'params': {},
			},
			{
				'handler': 'get entry',
				'params': {
					'id': '123',
				},
			},
		],
		'utilsExpected': [
			{
				'handler': 'get entry',
				'params': {
					'id': '123',
				},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. ALL is a Hono wildcard method, not a Utils method alias. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.blog-comment',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 241,
			'title': 'GET /entry/123/comment/456',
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
		'path': '/entry/123/comment/456',
		'expected': [
			{
				'handler': 'middleware a',
				'params': {},
			},
			{
				'handler': 'middleware b',
				'params': {},
			},
			{
				'handler': 'get comment',
				'params': {
					'id': '123',
					'comment_id': '456',
				},
			},
		],
		'utilsExpected': [
			{
				'handler': 'get comment',
				'params': {
					'id': '123',
					'comment_id': '456',
				},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. ALL is a Hono wildcard method, not a Utils method alias. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.blog-post',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 254,
			'title': 'POST /entry',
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
		'method': 'POST',
		'path': '/entry',
		'expected': [
			{
				'handler': 'middleware a',
				'params': {},
			},
			{
				'handler': 'middleware c',
				'params': {},
			},
			{
				'handler': 'post entry',
				'params': {},
			},
		],
		'utilsExpected': [
			{
				'handler': 'post entry',
				'params': {},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. ALL is a Hono wildcard method, not a Utils method alias. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.blog-delete',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 261,
			'title': 'DELETE /entry',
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
		'method': 'DELETE',
		'path': '/entry',
		'expected': [
			{
				'handler': 'middleware a',
				'params': {},
			},
		],
		'utilsExpected': [],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. ALL is a Hono wildcard method, not a Utils method alias. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.scoped-params',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 275,
			'title': 'GET /entry/123/show',
		},
		'routes': [
			[
				'ALL',
				'*',
				'middleware a',
			],
			[
				'GET',
				'/entry/:id/*',
				'middleware b',
			],
			[
				'GET',
				'/entry/:id/:action',
				'action',
			],
		],
		'method': 'GET',
		'path': '/entry/123/show',
		'expected': [
			{
				'handler': 'middleware a',
				'params': {},
			},
			{
				'handler': 'middleware b',
				'params': {
					'id': '123',
				},
			},
			{
				'handler': 'action',
				'params': {
					'id': '123',
					'action': 'show',
				},
			},
		],
		'utilsExpected': [
			{
				'handler': 'action',
				'params': {
					'id': '123',
					'action': 'show',
				},
			},
		],
		'difference':
			'Hono wildcard grammar is not implemented by Utils; a star in a Utils route is literal. Utils selects one route owner; Hono collects matching handlers in registration order.',
	},
	{
		'id': 'router.hierarchy',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 290,
			'title': 'hierarchy',
		},
		'routes': [
			[
				'GET',
				'/posts/:id/comments/:comment_id',
				'foo',
			],
			[
				'GET',
				'/posts/:id',
				'bar',
			],
		],
		'method': 'GET',
		'path': '/',
		'expected': [],
	},
	{
		'id': 'router.duplicate-param-self',
		'source': {
			'path': 'src/router/common.case.test.ts',
			'line': 300,
			'title': 'self',
		},
		'routes': [
			[
				'GET',
				'/:id/:id',
				'foo',
			],
		],
		'method': 'GET',
		'path': '/123/456',
		'expected': [
			{
				'handler': 'foo',
				'params': {
					'id': '123',
				},
			},
		],
		'utilsExpected': [
			{
				'handler': 'foo',
				'params': {
					'id': '456',
				},
			},
		],
		'difference': 'Hono keeps the first duplicate parameter; Utils parseParameters retains the last occurrence.',
	},
];
