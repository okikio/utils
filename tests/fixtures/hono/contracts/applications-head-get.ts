/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { ApplicationCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with application.head-get. Keep upstream execution order. */
export const cases: readonly ApplicationCaseType[] = [
	{
		'id': 'application.head-get',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2917,
			'title': 'Should return 200 response with body - GET /page',
		},
		'application': 'head',
		'path': '/page',
		'expected': {
			'status': 200,
			'body': '/page',
			'headers': {
				'X-Message': 'Foo',
				'X-Method': 'GET',
			},
		},
	},
	{
		'id': 'application.head-bodyless',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2925,
			'title': 'Should return 200 response without body - HEAD /page',
		},
		'application': 'head',
		'path': '/page',
		'expected': {
			'status': 200,
			'bodyMissing': true,
			'headers': {
				'X-Message': 'Foo',
				'X-Method': 'HEAD',
			},
		},
		'method': 'HEAD',
	},
	{
		'id': 'application.strict-no-slash',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 318,
			'title': '/hello/ is not found',
		},
		'application': 'strict',
		'path': '/hello',
		'expected': {
			'status': 200,
		},
		'adaptation': 'Strict path matching, no normalization middleware.',
	},
	{
		'id': 'application.strict-extra-slash',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 318,
			'title': '/hello/ is not found',
		},
		'application': 'strict',
		'path': '/hello/',
		'expected': {
			'status': 404,
		},
		'adaptation': 'Strict path matching, no normalization middleware.',
	},
	{
		'id': 'application.strict-with-slash',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 335,
			'title': '/hello is not found',
		},
		'application': 'strict-slash',
		'path': '/hello/',
		'expected': {
			'status': 200,
		},
		'adaptation': 'Strict path matching, no normalization middleware.',
	},
	{
		'id': 'application.strict-missing-slash',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 335,
			'title': '/hello is not found',
		},
		'application': 'strict-slash',
		'path': '/hello',
		'expected': {
			'status': 404,
		},
		'adaptation': 'Strict path matching, no normalization middleware.',
	},
	{
		'id': 'application.loose-no-slash',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 352,
			'title': '/hello and /hello/ are treated as the same',
		},
		'application': 'loose',
		'path': '/hello',
		'expected': {
			'status': 200,
		},
		'adaptation':
			'Utils registers both literal variants for the non-strict Hono application; trailingSlash() redirects and is not the same matching policy.',
	},
	{
		'id': 'application.loose-with-slash',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 352,
			'title': '/hello and /hello/ are treated as the same',
		},
		'application': 'loose',
		'path': '/hello/',
		'expected': {
			'status': 200,
		},
		'adaptation':
			'Utils registers both literal variants for the non-strict Hono application; trailingSlash() redirects and is not the same matching policy.',
	},
];
