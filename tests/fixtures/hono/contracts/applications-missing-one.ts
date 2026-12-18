/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { ApplicationCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with application.missing-one. Keep upstream execution order. */
export const cases: readonly ApplicationCaseType[] = [
	{
		'id': 'application.missing-one',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1339,
			'title': 'Custom 404 Not Found',
		},
		'application': 'missing-one',
		'path': '/foo',
		'expected': {
			'status': 404,
			'body': '404 Not Found + Middleware',
		},
		'adaptation':
			'Utils configures the Hono default not-found text explicitly; each suffix middleware awaits and consumes its owned inner response.',
	},
	{
		'id': 'application.missing-two',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1362,
			'title': 'Custom 404 Not Found',
		},
		'application': 'missing-two',
		'path': '/foo',
		'expected': {
			'status': 404,
			'body': '404 Not Found + Middleware 2 + Middleware 1',
		},
		'adaptation': 'Explicit not-found text and two onion middleware owners.',
	},
	{
		'id': 'application.error',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1447,
			'title': 'Custom Error Message',
		},
		'application': 'error',
		'path': '/error',
		'expected': {
			'status': 500,
			'body': 'Custom Error Message',
			'headers': {
				'x-debug': 'This is Error',
			},
		},
		'adaptation':
			'Custom Hono onError versus Utils catchErrors map; Promise.resolve replaces the upstream scheduler delay.',
	},
	{
		'id': 'application.middleware-error',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1447,
			'title': 'Custom Error Message',
		},
		'application': 'error',
		'path': '/error-middleware',
		'expected': {
			'status': 500,
			'body': 'Custom Error Message',
			'headers': {
				'x-debug': 'This is Middleware Error',
			},
		},
		'adaptation':
			'Custom Hono onError versus Utils catchErrors map; Promise.resolve replaces the upstream scheduler delay.',
	},
	{
		'id': 'application.async-error',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1482,
			'title': 'Custom Error Message',
		},
		'application': 'async-error',
		'path': '/error',
		'expected': {
			'status': 500,
			'body': 'Custom Error Message with Promised',
			'headers': {
				'x-debug': 'This is Error',
			},
		},
		'adaptation':
			'Custom Hono onError versus Utils catchErrors map; Promise.resolve replaces the upstream scheduler delay.',
	},
	{
		'id': 'application.async-middleware-error',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1482,
			'title': 'Custom Error Message',
		},
		'application': 'async-error',
		'path': '/error-middleware',
		'expected': {
			'status': 500,
			'body': 'Custom Error Message with Promised',
			'headers': {
				'x-debug': 'This is Middleware Error',
			},
		},
		'adaptation':
			'Custom Hono onError versus Utils catchErrors map; Promise.resolve replaces the upstream scheduler delay.',
	},
	{
		'id': 'application.error-in-missing',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 1649,
			'title': 'Should handle the error thrown in `notFound()``',
		},
		'application': 'missing-error',
		'path': '/',
		'expected': {
			'status': 400,
			'body': 'Error in Not Found',
		},
		'adaptation': 'Utils catchErrors surrounds the notFound handler; no undefined-returning middleware is ported.',
	},
	{
		'id': 'application.method-purge',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2027,
			'title': 'Should handle PURGE method with RegExpRouter',
		},
		'application': 'methods',
		'path': '/hello',
		'expected': {
			'status': 200,
			'body': 'hello',
		},
		'method': 'PURGE',
	},
	{
		'id': 'application.method-put',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2063,
			'title': 'Should return 200 with PUT',
		},
		'application': 'methods',
		'path': '/posts/123',
		'expected': {
			'status': 200,
			'body': '{"postId":"123","method":"PUT"}',
		},
		'method': 'PUT',
	},
	{
		'id': 'application.method-delete',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2075,
			'title': 'Should return 200 with DELETE',
		},
		'application': 'methods',
		'path': '/posts/123',
		'expected': {
			'status': 200,
			'body': '{"postId":"123","method":"DELETE"}',
		},
		'method': 'DELETE',
	},
	{
		'id': 'application.method-post-miss',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2087,
			'title': 'Should return 404 with POST',
		},
		'application': 'methods',
		'path': '/posts/123',
		'expected': {
			'status': 404,
		},
		'method': 'POST',
	},
	{
		'id': 'application.method-query',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2097,
			'title': 'Should handle QUERY method with app.query()',
		},
		'application': 'methods',
		'path': '/query',
		'expected': {
			'status': 202,
			'body': 'Accepted',
		},
		'method': 'QUERY',
	},
	{
		'id': 'application.mount-root',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2674,
			'title': 'Should return responses from Hono app',
		},
		'application': 'mount',
		'path': '/',
		'expected': {
			'status': 200,
			'body': 'Hono',
			'headers': {
				'x-message': 'Foo',
			},
		},
		'headers': {},
	},
	{
		'id': 'application.mount-base',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2681,
			'title': 'Should return responses from AnotherApp',
		},
		'application': 'mount',
		'path': '/another-app',
		'expected': {
			'status': 200,
			'body': 'AnotherApp',
			'headers': {
				'x-message': 'Foo',
			},
		},
		'headers': {},
	},
	{
		'id': 'application.mount-hello',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2681,
			'title': 'Should return responses from AnotherApp',
		},
		'application': 'mount',
		'path': '/another-app/hello',
		'expected': {
			'status': 200,
			'body': 'Hello from AnotherApp',
			'headers': {
				'x-message': 'Foo',
			},
		},
		'headers': {},
	},
	{
		'id': 'application.mount-header',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2681,
			'title': 'Should return responses from AnotherApp',
		},
		'application': 'mount',
		'path': '/another-app/header',
		'expected': {
			'status': 200,
			'body': 'Message Foo!',
			'headers': {
				'x-message': 'Foo',
			},
		},
		'headers': {
			'x-message': 'Message Foo!',
		},
	},
	{
		'id': 'application.mount-missing',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2681,
			'title': 'Should return responses from AnotherApp',
		},
		'application': 'mount',
		'path': '/another-app/not-found',
		'expected': {
			'status': 404,
			'body': 'Not Found from AnotherApp',
			'headers': {
				'x-message': 'Foo',
			},
		},
		'headers': {},
	},
	{
		'id': 'application.mount-query',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2681,
			'title': 'Should return responses from AnotherApp',
		},
		'application': 'mount',
		'path': '/another-app/with-query?foo=bar&baz=qux',
		'expected': {
			'status': 200,
			'body': 'foo=bar&baz=qux',
			'headers': {
				'x-message': 'Foo',
			},
		},
		'headers': {},
	},
	{
		'id': 'application.mount-slash',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2730,
			'title': 'Should return responses from AnotherApp - sub + slash',
		},
		'application': 'mount',
		'path': '/another-app2/sub-slash',
		'expected': {
			'status': 200,
			'body': 'AnotherApp',
			'headers': {
				'x-message': 'Foo',
			},
		},
		'headers': {},
	},
	{
		'id': 'application.mount-basepath',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2736,
			'title': 'Should return responses from AnotherApp - with `basePath()`',
		},
		'application': 'mount-api',
		'path': '/api/another-app',
		'expected': {
			'status': 200,
			'body': 'AnotherApp',
		},
		'adaptation': 'Utils authors the full mount prefix; Hono authors it through basePath().',
	},
	{
		'id': 'application.mount-unicode',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2746,
			'title': 'Should strip a decoded non-ASCII mount prefix',
		},
		'application': 'mount-unicode',
		'path': '/api/%C3%A9/hello',
		'expected': {
			'status': 200,
			'body': '/hello',
		},
		'utilsExpected': {
			'status': 404,
		},
		'difference': 'Hono matches a decoded non-ASCII mount prefix; Utils matches the raw encoded pathname prefix.',
	},
	{
		'id': 'application.mount-encoded-slash',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2756,
			'title': 'Should preserve an encoded slash as a literal path segment after stripping the prefix',
		},
		'application': 'mount-slash',
		'path': '/api/v1/admin%2Fsecret',
		'expected': {
			'status': 200,
			'body': '/admin%2Fsecret',
		},
	},
	{
		'id': 'application.mount-encoded-percent',
		'source': {
			'path': 'src/hono.test.ts',
			'line': 2766,
			'title': 'Should preserve encoded percent characters after stripping the prefix',
		},
		'application': 'mount-percent',
		'path': '/api/foo%252Fbar',
		'expected': {
			'status': 200,
			'body': '/foo%252Fbar',
		},
	},
];
