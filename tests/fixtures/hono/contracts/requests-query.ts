/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RequestCaseType } from '#fixtures/hono/contracts/types.ts';
import { nativeRequestMetadata } from '#fixtures/hono/contracts/native.ts';

const jsonBytes = [123, 34, 102, 111, 111, 34, 58, 34, 98, 97, 114, 34, 125] as const;
/** Cases starting with request.query. Keep upstream execution order. */
export const cases: readonly RequestCaseType[] = [
	{
		'id': 'request.query',
		'source': {
			'path': 'src/request.test.ts',
			'line': 10,
			'title': 'req.query() and req.queries()',
		},
		'operation': 'query',
		'expected': {
			'page': '2',
			'q': null,
			'tag': [
				'A',
				'B',
			],
			'q2': null,
		},
		'url': 'http://localhost?page=2&tag=A&tag=B',
		'keys': [
			'page',
			'q',
			'tag',
			'q2',
		],
	},
	{
		'id': 'request.query-special',
		'source': {
			'path': 'src/request.test.ts',
			'line': 29,
			'title': 'decode special chars',
		},
		'operation': 'query',
		'expected': {
			'mail': 'framework@hono.dev',
			'tag': [
				'@1',
				'@2',
			],
		},
		'url': 'http://localhost?mail=framework%40hono.dev&tag=%401&tag=%402',
		'keys': [
			'mail',
			'tag',
		],
	},
	{
		'id': 'request.empty-header',
		'source': {
			'path': 'src/request.test.ts',
			'line': 227,
			'title': 'empty string is a valid header value',
		},
		'operation': 'headers',
		'expected': {
			'foo': '',
		},
		'headers': {
			'foo': '',
		},
		'keys': [
			'foo',
		],
	},
	{
		'id': 'request.header-casing',
		'source': {
			'path': 'src/request.test.ts',
			'line': 233,
			'title': 'Keys of the arguments for req.header() are not case-sensitive',
		},
		'operation': 'headers',
		'expected': {
			'Content-Type': 'application/json',
			'content-type': 'application/json',
			'ApiKey': 'abc',
			'apikey': 'abc',
		},
		'headers': {
			'Content-Type': 'application/json',
			'ApiKey': 'abc',
		},
		'keys': [
			'Content-Type',
			'content-type',
			'ApiKey',
			'apikey',
		],
	},
	{
		'id': 'request.cache-text',
		'source': {
			'path': 'src/request.test.ts',
			'line': 259,
			'title': 'req.text()',
		},
		'operation': 'body-cache',
		'expected': ['{"foo":"bar"}', { foo: 'bar' }, jsonBytes, jsonBytes, {
			text: '{"foo":"bar"}',
			type: 'text/plain;charset=utf-8',
		}],
		'body': '{"foo":"bar"}',
		'bodyKind': 'text',
		'order': [
			'text',
			'json',
			'arrayBuffer',
			'bytes',
			'blob',
		],
		'adaptation':
			'Utils explicitly memoizes bounded raw bytes, then decodes each view. Hono automatically caches body methods; this is composed cache behavior, not equivalent default APIs.',
		'utilsExpected': ['{"foo":"bar"}', { foo: 'bar' }, jsonBytes, jsonBytes, {
			text: '{"foo":"bar"}',
			type: nativeRequestMetadata.textHeader,
		}],
		'difference':
			'Hono reconstructs cached Blob views with native Response; the Utils byte-cache example retains the source Request Content-Type. Native Bun metadata differences remain visible.',
	},
	{
		'id': 'request.cache-json',
		'source': {
			'path': 'src/request.test.ts',
			'line': 277,
			'title': 'req.json()',
		},
		'operation': 'body-cache',
		'expected': [{ foo: 'bar' }, '{"foo":"bar"}', jsonBytes, jsonBytes, {
			text: '{"foo":"bar"}',
			type: 'text/plain;charset=utf-8',
		}],
		'body': '{"foo":"bar"}',
		'bodyKind': 'text',
		'order': [
			'json',
			'text',
			'arrayBuffer',
			'bytes',
			'blob',
		],
		'adaptation':
			'Utils explicitly memoizes bounded raw bytes, then decodes each view. Hono automatically caches body methods; this is composed cache behavior, not equivalent default APIs.',
		'utilsExpected': [{ foo: 'bar' }, '{"foo":"bar"}', jsonBytes, jsonBytes, {
			text: '{"foo":"bar"}',
			type: nativeRequestMetadata.textHeader,
		}],
		'difference':
			'Hono reconstructs cached Blob views with native Response; the Utils byte-cache example retains the source Request Content-Type. Native Bun metadata differences remain visible.',
	},
	{
		'id': 'request.cache-array-buffer',
		'source': {
			'path': 'src/request.test.ts',
			'line': 307,
			'title': 'req.arrayBuffer()',
		},
		'operation': 'body-cache',
		'expected': [jsonBytes, '{"foo":"bar"}', { foo: 'bar' }, jsonBytes, {
			text: '{"foo":"bar"}',
			type: nativeRequestMetadata.bytesBlobType,
		}],
		'body': '{"foo":"bar"}',
		'bodyKind': 'bytes',
		'order': [
			'arrayBuffer',
			'text',
			'json',
			'bytes',
			'blob',
		],
		'adaptation':
			'Utils explicitly memoizes bounded raw bytes, then decodes each view. Hono automatically caches body methods; this is composed cache behavior, not equivalent default APIs.',
		'utilsExpected': [jsonBytes, '{"foo":"bar"}', { foo: 'bar' }, jsonBytes, { text: '{"foo":"bar"}', type: '' }],
		'difference':
			'Hono reconstructs cached Blob views with native Response; the Utils byte-cache example retains the source Request Content-Type. Native Bun metadata differences remain visible.',
	},
	{
		'id': 'request.cache-bytes',
		'source': {
			'path': 'src/request.test.ts',
			'line': 326,
			'title': 'req.bytes()',
		},
		'operation': 'body-cache',
		'expected': [jsonBytes, '{"foo":"bar"}', { foo: 'bar' }, jsonBytes, {
			text: '{"foo":"bar"}',
			type: nativeRequestMetadata.bytesBlobType,
		}],
		'body': '{"foo":"bar"}',
		'bodyKind': 'bytes',
		'order': [
			'bytes',
			'text',
			'json',
			'arrayBuffer',
			'blob',
		],
		'adaptation':
			'Utils explicitly memoizes bounded raw bytes, then decodes each view. Hono automatically caches body methods; this is composed cache behavior, not equivalent default APIs.',
		'utilsExpected': [jsonBytes, '{"foo":"bar"}', { foo: 'bar' }, jsonBytes, { text: '{"foo":"bar"}', type: '' }],
		'difference':
			'Hono reconstructs cached Blob views with native Response; the Utils byte-cache example retains the source Request Content-Type. Native Bun metadata differences remain visible.',
	},
	{
		'id': 'request.cache-blob',
		'source': {
			'path': 'src/request.test.ts',
			'line': 347,
			'title': 'req.blob()',
		},
		'operation': 'body-cache',
		'expected': [
			{ text: '{"foo":"bar"}', type: nativeRequestMetadata.jsonBlobType },
			'{"foo":"bar"}',
			{ foo: 'bar' },
			jsonBytes,
			jsonBytes,
		],
		'body': '{"foo":"bar"}',
		'bodyKind': 'blob',
		'order': [
			'blob',
			'text',
			'json',
			'arrayBuffer',
			'bytes',
		],
		'adaptation':
			'Utils explicitly memoizes bounded raw bytes, then decodes each view. Hono automatically caches body methods; this is composed cache behavior, not equivalent default APIs.',
	},
	{
		'id': 'request.cache-json-whitespace',
		'source': {
			'path': 'src/request.test.ts',
			'line': 295,
			'title': 'req.json() should keep the content as is',
		},
		'operation': 'body-cache',
		'expected': [
			{
				'foo': 'bar',
			},
			'{ "foo" : "bar" }',
		],
		'body': '{ "foo" : "bar" }',
		'order': [
			'json',
			'text',
		],
		'adaptation': 'Explicit Utils memoize(readBody) preserves original bytes instead of reserializing JSON.',
	},
	{
		'id': 'request.form-data',
		'source': {
			'path': 'src/request.test.ts',
			'line': 364,
			'title': 'req.formData()',
		},
		'operation': 'form',
		'expected': {
			'foo': 'bar',
		},
		'keys': [
			'foo',
		],
		'adaptation':
			'Hono req.formData() versus bounded Utils parseForm(); compare parsed fields, not multipart boundary text.',
	},
	{
		'id': 'request.parse-form',
		'source': {
			'path': 'src/request.test.ts',
			'line': 381,
			'title': 'should parse form data',
		},
		'operation': 'form',
		'expected': {
			'foo': 'bar',
		},
		'keys': [
			'foo',
		],
	},
	{
		'id': 'request.parse-form-file',
		'source': {
			'path': 'src/request.test.ts',
			'line': 397,
			'title': 'should parse form data even if formData() is called before parseBody()',
		},
		'operation': 'form',
		'expected': {
			'foo': 'bar',
			'file': {
				'name': 't.txt',
				'type': nativeRequestMetadata.textFileType,
				'text': 'hello',
			},
		},
		'keys': [
			'foo',
			'file',
		],
		'adaptation':
			'Compare parseBody field/file results. Hono preceding formData() cache call is not ported; Utils has one bounded parseForm owner.',
	},
	{
		'id': 'request.nonform-text',
		'source': {
			'path': 'src/request.test.ts',
			'line': 423,
			'title': 'text()',
		},
		'operation': 'non-form',
		'expected': {
			'parsed': {},
			'view': '{"event":"push"}',
		},
		'body': '{"event":"push"}',
		'headers': {
			'Content-Type': 'application/json',
		},
		'order': [
			'text',
		],
		'utilsExpected': {
			'code': 'unsupported-content-type',
			'view': '{"event":"push"}',
		},
		'difference':
			'Hono parseBody() returns an empty object for JSON; Utils parseForm rejects non-form media types before reading the body. The remaining byte view stays readable.',
	},
	{
		'id': 'request.nonform-json',
		'source': {
			'path': 'src/request.test.ts',
			'line': 429,
			'title': 'json()',
		},
		'operation': 'non-form',
		'expected': {
			'parsed': {},
			'view': {
				'event': 'push',
			},
		},
		'body': '{"event":"push"}',
		'headers': {
			'Content-Type': 'application/json',
		},
		'order': [
			'json',
		],
		'utilsExpected': {
			'code': 'unsupported-content-type',
			'view': {
				'event': 'push',
			},
		},
		'difference':
			'Hono parseBody() returns an empty object for JSON; Utils parseForm rejects non-form media types before reading the body. The remaining byte view stays readable.',
	},
];
