/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { ResponseCaseType } from '#fixtures/hono/contracts/types.ts';

/** Cases starting with response.array-empty. Keep upstream execution order. */
export const cases: readonly ResponseCaseType[] = [
	{
		'id': 'response.array-empty',
		'source': {
			'path': 'src/context.test.ts',
			'line': 488,
			'title': 'Should remove existing header when new value is empty array',
		},
		'operation': 'json',
		'expected': {
			'headers': {
				'X-Test': null,
			},
		},
		'body': {
			'test': 'data',
		},
		'before': [
			[
				'X-Test',
				'existing',
			],
		],
		'headers': {
			'X-Test': [],
		},
		'adaptation':
			'Empty header-array removal is explicit in the Utils composition; mergeHeaders alone does not express deletion.',
	},
	{
		'id': 'response.problem-type',
		'source': {
			'path': 'src/context.test.ts',
			'line': 496,
			'title': 'Should override the default Content-Type even if the header name casing differs',
		},
		'operation': 'json',
		'expected': {
			'headers': {
				'Content-Type': 'application/problem+json',
			},
		},
		'body': {
			'type': 'urn:example:error',
		},
		'status': 400,
		'headers': {
			'content-type': 'application/problem+json',
		},
	},
	{
		'id': 'response.casing-last',
		'source': {
			'path': 'src/context.test.ts',
			'line': 503,
			'title': 'Should apply the last value when header names differ only in casing',
		},
		'operation': 'body',
		'expected': {
			'headers': {
				'X-Custom': 'second',
			},
		},
		'body': 'foo',
		'headers': {
			'X-Custom': 'first',
			'x-custom': 'second',
		},
	},
	{
		'id': 'response.response-init-json',
		'source': {
			'path': 'src/context.test.ts',
			'line': 519,
			'title': 'c.json()',
		},
		'operation': 'response-init',
		'expected': {
			'status': 401,
			'mediaType': 'application/json',
			'body': '{"message":"Unauthorized"}',
			'headers': {
				'x-custom': 'custom message',
			},
		},
		'body': {
			'message': 'Unauthorized',
		},
		'original': {
			'body': 'Unauthorized',
			'status': 401,
			'headers': {
				'content-type': 'text/plain',
				'x-custom': 'custom message',
			},
		},
		'adaptation':
			'Hono respond-method ResponseInit overload versus native Response status/headers and explicit Utils mergeHeaders; output only, not identical context APIs.',
	},
	{
		'id': 'response.response-init-body',
		'source': {
			'path': 'src/context.test.ts',
			'line': 541,
			'title': 'c.body()',
		},
		'operation': 'response-init',
		'expected': {
			'mediaType': 'text/html',
			'body': '<h2>Hello</h2>',
		},
		'body': '<h2>Hello</h2>',
		'original': {
			'body': '<h1>Hello</h1>',
			'status': 200,
			'headers': {
				'content-type': 'text/html',
			},
		},
		'adaptation':
			'Hono respond-method ResponseInit overload versus native Response status/headers and explicit Utils mergeHeaders; output only, not identical context APIs.',
	},
	{
		'id': 'response.response-init-text',
		'source': {
			'path': 'src/context.test.ts',
			'line': 568,
			'title': 'c.text()',
		},
		'operation': 'response-init',
		'expected': {
			'mediaType': 'text/plain',
			'body': 'foo',
		},
		'body': 'foo',
		'original': {
			'body': '{"foo":"bar"}',
			'status': 200,
			'headers': {},
		},
		'adaptation':
			'Hono respond-method ResponseInit overload versus native Response status/headers and explicit Utils mergeHeaders; output only, not identical context APIs.',
	},
	{
		'id': 'response.response-init-html',
		'source': {
			'path': 'src/context.test.ts',
			'line': 575,
			'title': 'c.html()',
		},
		'operation': 'response-init',
		'expected': {
			'mediaType': 'text/html',
			'body': '<h1>foo</h1>',
		},
		'body': '<h1>foo</h1>',
		'original': {
			'body': 'foo',
			'status': 200,
			'headers': {},
		},
		'adaptation':
			'Hono respond-method ResponseInit overload versus native Response status/headers and explicit Utils mergeHeaders; output only, not identical context APIs.',
	},
	{
		'id': 'response.reassign-cookies',
		'source': {
			'path': 'src/context.test.ts',
			'line': 413,
			'title': 'Should set cookie headers when re-assigning Response to `c.res`',
		},
		'operation': 'replace-cookie',
		'expected': {
			'cookies': [
				'foo=bar; Path=/',
				'foo2=bar2; Path=/',
			],
		},
		'adaptation':
			'Hono c.res reassignment inherits previous cookie fields over replacement cookies. Utils states that precedence explicitly with mergeHeaders(new, previous).',
	},
	{
		'id': 'response.previous-cookie',
		'source': {
			'path': 'src/context.test.ts',
			'line': 430,
			'title': 'Should keep previous cookies in response headers',
		},
		'operation': 'compose-cookie',
		'expected': {
			'cookieMembership': {
				'foo=bar; Path=/': true,
				'foo2=bar2; Path=/': true,
			},
		},
		'adaptation':
			'Hono setCookie plus existing response cookies versus explicit Utils appendHeaders; cookie formatting is authored literally, not a Utils cookie serializer claim.',
	},
	{
		'id': 'response.init-cookies',
		'source': {
			'path': 'src/context.test.ts',
			'line': 552,
			'title': 'c.body() should retain context cookies from context and original response',
		},
		'operation': 'init-cookie',
		'expected': {
			'cookieMembership': {
				'context=1; Path=/': true,
				'context=2; Path=/': true,
				'response=1; Path=/': true,
			},
		},
		'adaptation':
			'Compare retained cookie occurrences from Hono context and ResponseInit against explicit Utils appendHeaders. Compare membership as asserted upstream; do not freeze cookie ordering.',
	},
];
