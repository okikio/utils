/** Adapted upstream literal observations. See README.md and HONO-LICENSE. @module */
import type { RequestCaseType } from '#fixtures/hono/contracts/types.ts';
import { nativeRequestMetadata } from '#fixtures/hono/contracts/native.ts';

/** Cases starting with request.nonform-arrayBuffer. Keep upstream execution order. */
export const cases: readonly RequestCaseType[] = [
	{
		'id': 'request.nonform-arrayBuffer',
		'source': {
			'path': 'src/request.test.ts',
			'line': 435,
			'title': 'arrayBuffer()',
		},
		'operation': 'non-form',
		'expected': {
			'parsed': {},
			'view': [
				123,
				34,
				101,
				118,
				101,
				110,
				116,
				34,
				58,
				34,
				112,
				117,
				115,
				104,
				34,
				125,
			],
		},
		'body': '{"event":"push"}',
		'headers': {
			'Content-Type': 'application/json',
		},
		'order': [
			'arrayBuffer',
		],
		'utilsExpected': {
			'code': 'unsupported-content-type',
			'view': [
				123,
				34,
				101,
				118,
				101,
				110,
				116,
				34,
				58,
				34,
				112,
				117,
				115,
				104,
				34,
				125,
			],
		},
		'difference':
			'Hono parseBody() returns an empty object for JSON; Utils parseForm rejects non-form media types before reading the body. The remaining byte view stays readable.',
	},
	{
		'id': 'request.nonform-bytes',
		'source': {
			'path': 'src/request.test.ts',
			'line': 441,
			'title': 'bytes()',
		},
		'operation': 'non-form',
		'expected': {
			'parsed': {},
			'view': [
				123,
				34,
				101,
				118,
				101,
				110,
				116,
				34,
				58,
				34,
				112,
				117,
				115,
				104,
				34,
				125,
			],
		},
		'body': '{"event":"push"}',
		'headers': {
			'Content-Type': 'application/json',
		},
		'order': [
			'bytes',
		],
		'utilsExpected': {
			'code': 'unsupported-content-type',
			'view': [
				123,
				34,
				101,
				118,
				101,
				110,
				116,
				34,
				58,
				34,
				112,
				117,
				115,
				104,
				34,
				125,
			],
		},
		'difference':
			'Hono parseBody() returns an empty object for JSON; Utils parseForm rejects non-form media types before reading the body. The remaining byte view stays readable.',
	},
	{
		'id': 'request.nonform-blob',
		'source': {
			'path': 'src/request.test.ts',
			'line': 447,
			'title': 'blob()',
		},
		'operation': 'non-form',
		'expected': {
			'parsed': {},
			'view': {
				'text': '{"event":"push"}',
				'type': nativeRequestMetadata.jsonBlobType,
			},
		},
		'body': '{"event":"push"}',
		'headers': {
			'Content-Type': 'application/json',
		},
		'order': [
			'blob',
		],
		'utilsExpected': {
			'code': 'unsupported-content-type',
			'view': {
				'text': '{"event":"push"}',
				'type': 'application/json',
			},
		},
		'difference':
			'Hono parseBody() returns an empty object for JSON; Utils parseForm rejects non-form media types before reading the body. The remaining byte view stays readable.',
	},
	{
		'id': 'request.clone-unconsumed',
		'source': {
			'path': 'src/request.test.ts',
			'line': 509,
			'title': 'clones unconsumed request object',
		},
		'operation': 'clone',
		'expected': {
			'method': 'POST',
			'url': 'http://localhost/',
			'text': '{"foo":"bar"}',
			'headers': {
				'content-type': 'application/json',
				'x-custom-header': 'custom-value',
			},
			'cache': 'no-cache',
			'credentials': 'include',
			'integrity': nativeRequestMetadata.integrity,
			'mode': 'cors',
			'redirect': 'follow',
			'referrer': nativeRequestMetadata.referrer,
			'referrerPolicy': nativeRequestMetadata.postReferrerPolicy,
			'different': true,
		},
		'body': '{"foo":"bar"}',
		'adaptation': 'Utils retains the native Request.clone operation; no Utils cloning wrapper is claimed.',
	},
	{
		'id': 'request.clone-consumed',
		'source': {
			'path': 'src/request.test.ts',
			'line': 546,
			'title': 'clones consumed request object',
		},
		'operation': 'consumed-clone',
		'expected': {
			'text': '{"foo":"bar"}',
			'authorization': 'Bearer token123',
		},
		'body': '{"foo":"bar"}',
		'utilsExpected': {
			'rejected': true,
		},
		'difference':
			'Hono reconstructs consumed requests from its automatic body cache; Utils bounded readBody leaves the native Request consumed and native clone rejects.',
	},
	{
		'id': 'request.header-prototype',
		'source': {
			'path': 'src/request.test.ts',
			'line': 247,
			'title': 'req.header() is not affected by a `__proto__` header name',
		},
		'operation': 'headers-prototype',
		'expected': {
			'prototypeNull': true,
		},
		'adaptation':
			'Preserve the upstream prototype observation. Its object-literal __proto__ syntax does not create an own header field; the following additional vector supplies an actual header.',
	},
	{
		'id': 'request.header-prototype-injected',
		'source': {
			'path': 'src/request.test.ts',
			'line': 247,
			'title': 'req.header() is not affected by a `__proto__` header name',
		},
		'operation': 'headers-prototype-injected',
		'expected': {
			'prototypeNull': true,
			'value': 'evil',
		},
		'adaptation':
			'Stronger additional input: use an actual __proto__ header tuple instead of the upstream non-own object-literal property. This extends the input and is not a literal-input port.',
	},
	{
		'id': 'request.nonform-formData',
		'source': {
			'path': 'src/request.test.ts',
			'line': 453,
			'title': 'formData()',
		},
		'operation': 'nonform-invalid',
		'expected': {
			'parsed': {},
			'rejected': true,
		},
		'body': '{"event":"push"}',
		'headers': {
			'Content-Type': 'application/json',
		},
		'utilsExpected': {
			'code': 'unsupported-content-type',
			'rejected': true,
		},
		'difference':
			'Hono parseBody returns {}; Utils parseForm rejects JSON. Both native formData decoders reject the subsequent incompatible media type.',
	},
	{
		'id': 'request.multipart-clone',
		'source': {
			'path': 'src/request.test.ts',
			'line': 572,
			'title': 'clones consumed multipart request with a matching boundary',
		},
		'operation': 'multipart-clone',
		'expected': {
			'boundaryMatches': true,
			'foo': 'bar',
			'file': {
				'name': 't.txt',
				'type': nativeRequestMetadata.textFileType,
				'text': 'hello',
			},
		},
		'utilsExpected': {
			'rejected': true,
		},
		'difference':
			'Hono rebuilds consumed multipart bodies and aligns the generated boundary with its reconstructed header. Utils has no automatic consumed-request reconstruction.',
	},
	{
		'id': 'request.multipart-stale-clone',
		'source': {
			'path': 'src/request.test.ts',
			'line': 596,
			'title': 'drops stale content length when cloning consumed multipart request',
		},
		'operation': 'multipart-stale-clone',
		'expected': {
			'hasContentLength': false,
			'foo': 'bar',
		},
		'utilsExpected': {
			'rejected': true,
		},
		'difference':
			'Hono drops stale Content-Length while reconstructing a consumed multipart request. Utils requires a deliberate new body owner and rejects native clone after its bounded form read.',
	},
	{
		'id': 'request.external-cache-clone',
		'source': {
			'path': 'src/request.test.ts',
			'line': 624,
			'title': 'clones request when external code populated bodyCache.json',
		},
		'operation': 'external-cache-clone',
		'expected': {
			'foo': 'bar',
		},
		'utilsExpected': {
			'rejected': true,
		},
		'difference':
			'Hono bodyCache.json is a framework-specific reconstruction authority. Utils request memoization does not retrofit native Request.clone().',
	},
	{
		'id': 'request.clone-get',
		'source': {
			'path': 'src/request.test.ts',
			'line': 642,
			'title': 'clones GET request without body',
		},
		'operation': 'clone-get',
		'expected': {
			'method': 'GET',
			'url': 'http://localhost/',
			'agent': 'test-agent',
			'cache': 'default',
			'redirect': 'manual',
			'referrerPolicy': nativeRequestMetadata.getReferrerPolicy,
			'different': true,
		},
		'adaptation': 'Utils retains native Request.clone; no Utils cloning wrapper is claimed.',
	},
	{
		'id': 'request.raw-consumed-clone',
		'source': {
			'path': 'src/request.test.ts',
			'line': 667,
			'title': 'clones request when raw body was consumed directly without HonoRequest methods',
		},
		'operation': 'raw-consumed-clone',
		'expected': {
			'rejected': true,
			'status': 500,
		},
		'utilsExpected': {
			'rejected': true,
			'kind': 'TypeError',
		},
		'difference':
			'Hono reports a public HTTPException status for an uncached consumed body; native Request.clone rejects with TypeError. Diagnostic wording is not part of this assertion.',
	},
];
