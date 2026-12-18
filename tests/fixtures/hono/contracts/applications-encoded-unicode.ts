/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { ApplicationCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with application.encoded-unicode. Keep upstream execution order. */
export const cases: readonly ApplicationCaseType[] = [
	{
		'id': 'application.encoded-unicode',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 811,
			'title': 'should decode path parameter',
		},
		'application': 'encoded-param',
		'path': '/users/%C3%A7awa%20y%C3%AE%3F',
		'expected': {
			'status': 200,
			'body': 'id is çawa yî?',
		},
	},
	{
		'id': 'application.encoded-slash',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 819,
			'title': 'should decode "/"',
		},
		'application': 'encoded-param',
		'path': '/users/hono%2Fposts',
		'expected': {
			'status': 200,
			'body': 'id is hono/posts',
		},
	},
	{
		'id': 'application.encoded-literal',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 827,
			'title': 'should decode alphabets',
		},
		'application': 'encoded-static',
		'path': '/users/%73tatic',
		'expected': {
			'status': 200,
			'body': 'static',
		},
		'utilsExpected': {
			'status': 404,
		},
		'difference': 'Hono decodes encoded literal path characters before matching; Utils matches the raw pathname.',
	},
	{
		'id': 'application.invalid-utf8',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 835,
			'title': 'should decode alphabets with invalid UTF-8 sequence',
		},
		'application': 'encoded-invalid',
		'path': '/%73tatic/%A4%A2',
		'expected': {
			'status': 200,
			'body': 'by c.req.param: %A4%A2',
		},
		'utilsExpected': {
			'status': 404,
		},
		'difference': 'The raw encoded static prefix does not match Utils; Hono preserves invalid parameter escapes.',
	},
	{
		'id': 'application.invalid-percent',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 845,
			'title': 'should decode alphabets with invalid percent encoding',
		},
		'application': 'encoded-invalid',
		'path': '/%73tatic/%a',
		'expected': {
			'status': 200,
			'body': 'by c.req.param: %a',
		},
		'utilsExpected': {
			'status': 404,
		},
		'difference': 'The raw encoded static prefix does not match Utils; Hono preserves invalid parameter escapes.',
	},
	{
		'id': 'application.double-encoded',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 855,
			'title': 'should not double decode',
		},
		'application': 'encoded-posts',
		'path': '/users/%2525',
		'expected': {
			'status': 200,
			'body': 'posts of %25',
		},
	},
	{
		'id': 'application.parameter',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 933,
			'title': 'param of /entry/:id is found',
		},
		'application': 'parameters',
		'path': '/entry/123',
		'expected': {
			'status': 200,
			'body': 'id is 123',
		},
	},
	{
		'id': 'application.parameter-key',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 939,
			'title': 'param of /entry/:id is found, even for Array object method names',
		},
		'application': 'parameters',
		'path': '/entry/key',
		'expected': {
			'status': 200,
			'body': 'id is key',
		},
	},
	{
		'id': 'application.parameter-unicode',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 945,
			'title': 'param of /entry/:id is decoded',
		},
		'application': 'parameters',
		'path': '/entry/%C3%A7awa%20y%C3%AE%3F',
		'expected': {
			'status': 200,
			'body': 'id is çawa yî?',
		},
	},
	{
		'id': 'application.query',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 957,
			'title': 'query of /search?name=sam is found',
		},
		'application': 'parameters',
		'path': '/search?name=sam',
		'expected': {
			'status': 200,
			'body': 'name is sam',
		},
	},
	{
		'id': 'application.query-first',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 963,
			'title': 'query of /search?name=sam&name=tom is found',
		},
		'application': 'parameters',
		'path': '/search?name=sam&name=tom',
		'expected': {
			'status': 200,
			'body': 'name is sam',
		},
	},
	{
		'id': 'application.query-many',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 969,
			'title': 'query of /multiple-values?q=foo&q=bar&limit=10 is found',
		},
		'application': 'parameters',
		'path': '/multiple-values?q=foo&q=bar&limit=10',
		'expected': {
			'status': 200,
			'body': 'q is foo and bar, limit is 10',
		},
	},
	{
		'id': 'application.request-header',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 975,
			'title': '/add-header header - X-Foo is Bar',
		},
		'application': 'parameters',
		'path': '/add-header',
		'expected': {
			'status': 200,
			'body': 'foo is Bar',
		},
		'headers': {
			'X-Foo': 'Bar',
		},
	},
	{
		'id': 'application.path-root',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1003,
			'title': 'Should get the path `/` correctly',
		},
		'application': 'path',
		'path': '/',
		'expected': {
			'status': 200,
			'body': '/',
		},
	},
	{
		'id': 'application.path-query',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1009,
			'title': 'Should get the path `/search` correctly with a query',
		},
		'application': 'path',
		'path': '/search?name=Hono',
		'expected': {
			'status': 200,
			'body': '/search',
		},
	},
	{
		'id': 'application.middleware-hello',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1106,
			'title': 'logging and custom header',
		},
		'application': 'middleware',
		'path': '/hello',
		'expected': {
			'status': 200,
			'body': 'hello',
			'headers': {
				'x-custom': 'root',
				'x-message': 'custom-header',
				'x-message-2': 'custom-header-2',
			},
		},
		'adaptation':
			'Utils uses explicitly scoped middleware predicates; Hono wildcard use() route collection is a different API.',
	},
	{
		'id': 'application.middleware-param',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1115,
			'title': 'logging and custom header with named param',
		},
		'application': 'middleware',
		'path': '/hello/message',
		'expected': {
			'status': 200,
			'body': 'message',
			'headers': {
				'x-custom': 'root',
				'x-message-2': 'custom-header-2',
			},
		},
	},
	{
		'id': 'application.middleware-json',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1123,
			'title': 'should return correct the content-type header',
		},
		'application': 'middleware',
		'path': '/json',
		'expected': {
			'status': 200,
			'mediaType': 'application/json',
		},
	},
	{
		'id': 'application.middleware-missing',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1129,
			'title': 'not found',
		},
		'application': 'middleware',
		'path': '/foo',
		'expected': {
			'status': 404,
			'body': 'Not Found Foo',
		},
	},
	{
		'id': 'application.chained',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1159,
			'title': 'GET /chained/abc',
		},
		'application': 'chained',
		'path': '/chained/abc',
		'expected': {
			'status': 200,
			'body': 'GET chained',
			'headers': {
				'x-after': 'abc',
			},
		},
		'adaptation': 'Explicit Utils middleware composition replaces Hono use(...handlers).',
	},
	{
		'id': 'application.multiple',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1187,
			'title': 'GET /multiple/abc',
		},
		'application': 'multiple',
		'path': '/multiple/abc',
		'expected': {
			'status': 200,
			'body': 'GET multiple',
			'headers': {
				'x-after': 'abc',
			},
		},
		'adaptation': 'Explicit Utils middleware composition replaces Hono use(...handlers).',
	},
	{
		'id': 'application.replacement-retains',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1214,
			'title': 'Should have the custom header',
		},
		'application': 'replacement',
		'path': '/normal',
		'expected': {
			'headers': {
				'x-custom': 'foo',
			},
		},
		'adaptation':
			'Utils explicitly merges the prior response headers when replacing its body; Hono c.res inherits automatically.',
	},
	{
		'id': 'application.replacement-drops',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1219,
			'title': 'Should not have the custom header',
		},
		'application': 'replacement',
		'path': '/overwrite',
		'expected': {
			'headers': {
				'x-custom': null,
			},
		},
		'adaptation': 'Return a new Utils response without copying headers; Hono clears c.res before replacement.',
	},
	{
		'id': 'application.custom-missing',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1320,
			'title': 'Custom 404 Not Found',
		},
		'application': 'missing',
		'path': '/foo',
		'expected': {
			'status': 404,
			'body': 'Custom 404 Not Found',
		},
	},
];
