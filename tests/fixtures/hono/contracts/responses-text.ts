/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { ResponseCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with response.text. Keep upstream execution order. */
export const cases: readonly ResponseCaseType[] = [
	{
		'id': 'response.text',
		'source': {
			'path': 'src/context.test.ts',
			'line': 48,
			'title': 'c.text()',
		},
		'operation': 'text',
		'expected': {
			'status': 201,
			'body': 'text in c',
			'mediaType': 'text/plain',
			'headers': {
				'X-Custom': 'Message',
			},
		},
		'body': 'text in c',
		'status': 201,
		'headers': {
			'X-Custom': 'Message',
		},
	},
	{
		'id': 'response.text-status',
		'source': {
			'path': 'src/context.test.ts',
			'line': 56,
			'title': 'c.text() with c.status()',
		},
		'operation': 'text',
		'expected': {
			'status': 404,
			'body': 'not found',
			'mediaType': 'text/plain',
		},
		'body': 'not found',
		'status': 404,
	},
	{
		'id': 'response.json',
		'source': {
			'path': 'src/context.test.ts',
			'line': 64,
			'title': 'c.json()',
		},
		'operation': 'json',
		'expected': {
			'status': 201,
			'body': '{"message":"Hello"}',
			'mediaType': 'application/json',
			'headers': {
				'X-Custom': 'Message',
			},
		},
		'body': {
			'message': 'Hello',
		},
		'status': 201,
		'headers': {
			'X-Custom': 'Message',
		},
	},
	{
		'id': 'response.html',
		'source': {
			'path': 'src/context.test.ts',
			'line': 73,
			'title': 'c.html()',
		},
		'operation': 'html',
		'expected': {
			'status': 201,
			'body': '<h1>Hello! Hono!</h1>',
			'mediaType': 'text/html',
			'headers': {
				'X-Custom': 'Message',
			},
		},
		'body': '<h1>Hello! Hono!</h1>',
		'status': 201,
		'headers': {
			'X-Custom': 'Message',
		},
		'adaptation':
			'Utils constructs native Responses with explicit header composition; async HTML awaits Promise.resolve instead of a timing-dependent timeout.',
	},
	{
		'id': 'response.async-html',
		'source': {
			'path': 'src/context.test.ts',
			'line': 81,
			'title': 'c.html() with async',
		},
		'operation': 'async-html',
		'expected': {
			'status': 201,
			'body': '<h1>Hello! Hono!</h1>',
			'mediaType': 'text/html',
			'headers': {
				'X-Custom': 'Message',
			},
		},
		'body': '<h1>Hello! Hono!</h1>',
		'status': 201,
		'headers': {
			'X-Custom': 'Message',
		},
		'adaptation':
			'Utils constructs native Responses with explicit header composition; async HTML awaits Promise.resolve instead of a timing-dependent timeout.',
	},
	{
		'id': 'response.redirect-relative',
		'source': {
			'path': 'src/context.test.ts',
			'line': 96,
			'title': 'c.redirect()',
		},
		'operation': 'redirect',
		'expected': {
			'status': 302,
			'headers': {
				'Location': '/destination',
			},
		},
		'location': '/destination',
		'adaptation':
			'Relative redirects require an explicit Location response; native Response.redirect only accepts absolute URLs. URL serialization preserves existing escapes.',
	},
	{
		'id': 'response.redirect-absolute',
		'source': {
			'path': 'src/context.test.ts',
			'line': 96,
			'title': 'c.redirect()',
		},
		'operation': 'redirect',
		'expected': {
			'status': 302,
			'headers': {
				'Location': 'https://example.com/destination',
			},
		},
		'location': 'https://example.com/destination',
		'adaptation':
			'Relative redirects require an explicit Location response; native Response.redirect only accepts absolute URLs. URL serialization preserves existing escapes.',
	},
	{
		'id': 'response.redirect-url',
		'source': {
			'path': 'src/context.test.ts',
			'line': 105,
			'title': 'c.redirect() w/ URL',
		},
		'operation': 'redirect',
		'expected': {
			'status': 302,
			'headers': {
				'Location': 'https://example.com/destination',
			},
		},
		'location': 'https://example.com/destination',
		'adaptation':
			'Relative redirects require an explicit Location response; native Response.redirect only accepts absolute URLs. URL serialization preserves existing escapes.',
	},
	{
		'id': 'response.redirect-multibyte',
		'source': {
			'path': 'src/context.test.ts',
			'line': 111,
			'title': 'c.redirect() w/ multibytes',
		},
		'operation': 'redirect',
		'expected': {
			'status': 302,
			'headers': {
				'Location': 'https://example.com/%E3%81%93%E3%82%93%E3%81%AB%E3%81%A1%E3%81%AF',
			},
		},
		'location': 'https://example.com/こんにちは',
		'adaptation':
			'Relative redirects require an explicit Location response; native Response.redirect only accepts absolute URLs. URL serialization preserves existing escapes.',
	},
	{
		'id': 'response.redirect-unchanged-0',
		'source': {
			'path': 'src/context.test.ts',
			'line': 126,
			'title': 'c.redirect() w/ ${urlString}',
		},
		'operation': 'redirect',
		'location': 'https://example.com/%hello',
		'expected': {
			'headers': {
				'Location': 'https://example.com/%hello',
			},
		},
		'adaptation':
			'Expansion of the upstream unchangedURLString data table; native URL serialization for absolute redirects.',
	},
	{
		'id': 'response.redirect-unchanged-1',
		'source': {
			'path': 'src/context.test.ts',
			'line': 126,
			'title': 'c.redirect() w/ ${urlString}',
		},
		'operation': 'redirect',
		'location': 'https://example.com/%E3%81%93%E3%82%93%E3%81%AB%E3%81%A1%E3%81%AF?abc',
		'expected': {
			'headers': {
				'Location': 'https://example.com/%E3%81%93%E3%82%93%E3%81%AB%E3%81%A1%E3%81%AF?abc',
			},
		},
		'adaptation':
			'Expansion of the upstream unchangedURLString data table; native URL serialization for absolute redirects.',
	},
	{
		'id': 'response.redirect-unchanged-2',
		'source': {
			'path': 'src/context.test.ts',
			'line': 126,
			'title': 'c.redirect() w/ ${urlString}',
		},
		'operation': 'redirect',
		'location': 'https://localhost/api?redirect_uri=https%3A%2F%2Fexample.com',
		'expected': {
			'headers': {
				'Location': 'https://localhost/api?redirect_uri=https%3A%2F%2Fexample.com',
			},
		},
		'adaptation':
			'Expansion of the upstream unchangedURLString data table; native URL serialization for absolute redirects.',
	},
	{
		'id': 'response.redirect-unchanged-3',
		'source': {
			'path': 'src/context.test.ts',
			'line': 126,
			'title': 'c.redirect() w/ ${urlString}',
		},
		'operation': 'redirect',
		'location': 'https://localhost/api?redirect_uri=https%3A%2F%2Fexample.com&scope=email%20profile',
		'expected': {
			'headers': {
				'Location': 'https://localhost/api?redirect_uri=https%3A%2F%2Fexample.com&scope=email%20profile',
			},
		},
		'adaptation':
			'Expansion of the upstream unchangedURLString data table; native URL serialization for absolute redirects.',
	},
	{
		'id': 'response.header',
		'source': {
			'path': 'src/context.test.ts',
			'line': 132,
			'title': 'c.header()',
		},
		'operation': 'body',
		'expected': {
			'headers': {
				'X-Foo': 'Bar',
			},
		},
		'body': 'Hi',
		'before': [
			[
				'X-Foo',
				'Bar',
			],
		],
	},
	{
		'id': 'response.append',
		'source': {
			'path': 'src/context.test.ts',
			'line': 139,
			'title': 'c.header() - append',
		},
		'operation': 'body',
		'expected': {
			'headers': {
				'X-Foo': 'Bar, Buzz',
			},
		},
		'body': 'Hi',
		'before': [
			[
				'X-Foo',
				'Bar',
			],
			[
				'X-Foo',
				'Buzz',
				true,
			],
		],
	},
	{
		'id': 'response.before-and-init',
		'source': {
			'path': 'src/context.test.ts',
			'line': 166,
			'title': 'Should set headers if already this.#headers is created by `c.header()`',
		},
		'operation': 'body',
		'expected': {
			'headers': {
				'X-Foo': 'Bar, Buzz',
				'X-Message': 'Hi',
			},
		},
		'body': 'Hi',
		'before': [
			[
				'X-Foo',
				'Bar',
			],
			[
				'X-Foo',
				'Buzz',
				true,
			],
		],
		'headers': {
			'X-Message': 'Hi',
		},
	},
	{
		'id': 'response.append-html',
		'source': {
			'path': 'src/context.test.ts',
			'line': 178,
			'title': 'c.header() - append, c.html()',
		},
		'operation': 'html',
		'expected': {
			'mediaType': 'text/html',
		},
		'body': '<h1>This rendered fine</h1>',
		'before': [
			[
				'X-Foo',
				'Bar',
				true,
			],
		],
	},
	{
		'id': 'response.delete',
		'source': {
			'path': 'src/context.test.ts',
			'line': 184,
			'title': 'c.header() - clear the header',
		},
		'operation': 'body',
		'expected': {
			'headers': {
				'X-Foo': null,
			},
		},
		'body': 'Hi',
		'before': [
			[
				'X-Foo',
				'Bar',
			],
			[
				'X-Foo',
				null,
			],
			[
				'X-Foo2',
				'Bar',
			],
		],
	},
];
