/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { ResponseCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with response.delete-appended. Keep upstream execution order. */
export const cases: readonly ResponseCaseType[] = [
	{
		'id': 'response.delete-appended',
		'source': {
			'path': 'src/context.test.ts',
			'line': 195,
			'title': 'c.header() - clear the header when append is true',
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
				true,
			],
			[
				'X-Foo',
				null,
			],
		],
	},
	{
		'id': 'response.array',
		'source': {
			'path': 'src/context.test.ts',
			'line': 201,
			'title': 'c.body() - multiple header',
		},
		'operation': 'body',
		'expected': {
			'headers': {
				'X-Foo': 'Bar, Buzz',
			},
		},
		'body': 'Hi',
		'headers': {
			'X-Foo': [
				'Bar',
				'Buzz',
			],
		},
	},
	{
		'id': 'response.type-after-vary',
		'source': {
			'path': 'src/context.test.ts',
			'line': 209,
			'title': 'c.body() - content-type cannot be overridden by the default response when append headers',
		},
		'operation': 'body',
		'expected': {
			'mediaType': 'text/html',
		},
		'body': '<h1>Hi</h1>',
		'before': [
			[
				'Vary',
				'Accept-Encoding',
				true,
			],
			[
				'Content-Type',
				'text/html',
			],
		],
		'adaptation': 'Explicit response-header composition replaces Hono lazy c.res header initialization.',
	},
	{
		'id': 'response.type-last',
		'source': {
			'path': 'src/context.test.ts',
			'line': 224,
			'title': 'c.body() - Different header settings require ensuring order',
		},
		'operation': 'body',
		'expected': {
			'mediaType': 'text/html',
		},
		'body': '<h1>Hi</h1>',
		'before': [
			[
				'Vary',
				'Accept-Encoding',
				true,
			],
			[
				'Content-Type',
				'image/png',
			],
			[
				'Content-Type',
				'text/html',
			],
		],
		'adaptation': 'Explicit response-header composition replaces Hono lazy c.res header initialization.',
	},
	{
		'id': 'response.status',
		'source': {
			'path': 'src/context.test.ts',
			'line': 232,
			'title': 'c.status()',
		},
		'operation': 'body',
		'expected': {
			'status': 201,
		},
		'body': 'Hi',
		'status': 201,
	},
	{
		'id': 'response.status-json',
		'source': {
			'path': 'src/context.test.ts',
			'line': 238,
			'title': 'Complex pattern',
		},
		'operation': 'json',
		'expected': {
			'status': 404,
			'mediaType': 'application/json',
			'body': '{"hono":"great app"}',
		},
		'body': {
			'hono': 'great app',
		},
		'status': 404,
	},
	{
		'id': 'response.precedence',
		'source': {
			'path': 'src/context.test.ts',
			'line': 247,
			'title': 'Has headers and status',
		},
		'operation': 'body',
		'expected': {
			'status': 201,
			'body': 'this is body',
			'headers': {
				'x-custom1': 'Message1',
				'x-custom2': 'Message2-Override',
				'x-custom3': 'Message3',
			},
		},
		'body': 'this is body',
		'status': 201,
		'before': [
			[
				'x-custom1',
				'Message1',
			],
			[
				'x-custom2',
				'Message2',
			],
		],
		'headers': {
			'x-custom3': 'Message3',
			'x-custom2': 'Message2-Override',
		},
		'adaptation':
			'Port response assembly assertions; subsequent c.status(202) mutation is Hono context-only and is not asserted here.',
	},
	{
		'id': 'response.inherited-status',
		'source': {
			'path': 'src/context.test.ts',
			'line': 269,
			'title': 'Inherit current status if not specified',
		},
		'operation': 'body',
		'expected': {
			'status': 201,
			'body': 'this is body',
			'headers': {
				'x-custom2': 'Message2-Override',
				'x-custom3': 'Message3',
			},
		},
		'body': 'this is body',
		'status': 201,
		'headers': {
			'x-custom3': 'Message3',
			'x-custom2': 'Message2-Override',
		},
		'adaptation': 'Utils supplies explicit status; Hono context status inheritance is not a Utils API.',
	},
	{
		'id': 'response.replace-headers',
		'source': {
			'path': 'src/context.test.ts',
			'line': 283,
			'title': 'Should append the previous headers to new Response',
		},
		'operation': 'replace',
		'expected': {
			'headers': {
				'x-custom1': 'Message1',
				'Content-Type': 'application/json',
			},
		},
		'body': 'foo2',
		'before': [
			[
				'x-custom1',
				'Message1',
			],
		],
		'headers': {
			'Content-Type': 'application/json',
			'x-custom2': 'Message2',
		},
		'adaptation': 'Utils merges headers explicitly instead of Hono c.res automatic reassignment inheritance.',
	},
	{
		'id': 'response.default-status',
		'source': {
			'path': 'src/context.test.ts',
			'line': 296,
			'title': 'Should return 200 response',
		},
		'operation': 'text',
		'expected': {
			'status': 200,
		},
		'body': 'Text',
	},
	{
		'id': 'response.no-content',
		'source': {
			'path': 'src/context.test.ts',
			'line': 301,
			'title': 'Should return 204 response',
		},
		'operation': 'body',
		'expected': {
			'status': 204,
			'body': '',
		},
		'body': null,
		'status': 204,
	},
	{
		'id': 'response.html-overrides-type',
		'source': {
			'path': 'src/context.test.ts',
			'line': 391,
			'title': 'Should return only one content-type value',
		},
		'operation': 'html',
		'expected': {
			'headers': {
				'Content-Type': 'text/html; charset=UTF-8',
			},
		},
		'body': 'foo',
		'before': [
			[
				'Content-Type',
				'foo',
			],
		],
	},
	{
		'id': 'response.text-overrides-type',
		'source': {
			'path': 'src/context.test.ts',
			'line': 397,
			'title': 'Should rewrite header values correctly',
		},
		'operation': 'text',
		'expected': {
			'mediaType': 'text/plain',
		},
		'body': 'foo',
		'before': [
			[
				'Content-Type',
				'text/html; charset=UTF-8',
			],
		],
	},
	{
		'id': 'response.init-retains-before',
		'source': {
			'path': 'src/context.test.ts',
			'line': 403,
			'title': 'Should set header values if the #this.headers is set and the arg is ResponseInit',
		},
		'operation': 'body',
		'expected': {
			'headers': {
				'foo': 'bar',
			},
		},
		'body': 'foo',
		'before': [
			[
				'foo',
				'bar',
			],
		],
		'headers': {
			'Content-Type': 'text/plain',
		},
	},
	{
		'id': 'response.cookies-existing',
		'source': {
			'path': 'src/context.test.ts',
			'line': 439,
			'title': 'Should set set-cookie header values if c.res is already defined',
		},
		'operation': 'text',
		'expected': {
			'headers': {
				'set-cookie': 'a, b, c',
			},
			'cookies': [
				'a',
				'b',
				'c',
			],
		},
		'body': 'Hi',
		'before': [
			[
				'set-cookie',
				[
					'a',
					'b',
					'c',
				],
			],
		],
		'adaptation': 'Utils appendHeaders/toHeaders explicitly preserve repeated cookie occurrences.',
	},
	{
		'id': 'response.array-overrides',
		'source': {
			'path': 'src/context.test.ts',
			'line': 480,
			'title': 'Should handle headers with array values correctly',
		},
		'operation': 'json',
		'expected': {
			'headers': {
				'X-Array': 'new1, new2',
			},
		},
		'body': {
			'test': 'data',
		},
		'before': [
			[
				'X-Array',
				'value1',
			],
		],
		'headers': {
			'X-Array': [
				'new1',
				'new2',
			],
		},
	},
];
