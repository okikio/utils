import { SchemaValidationError } from '@okikio/schema';
import * as json from '@okikio/collection/record/json';
import * as endpoint from '@okikio/server/endpoint';
import * as problem from '@okikio/http/problem';
import * as response from '@okikio/http/response';
import * as requestWire from '@okikio/http/request';
import { ServerProblems } from '../problems.ts';
import type { EffectiveServiceOperation, ServiceInputValues, ServiceStageResult } from './types.ts';
import {
	hasHeader,
	isAsyncIterable,
	paginationParameters,
	rawInput,
	responseContentType,
	streamFromAsync,
} from './body.ts';

const FrameworkProblemDefinitions = Object.freeze(
	Object.values(ServerProblems) satisfies readonly problem.ProblemDefinition[],
);

/**
 * Read each compiled input slot under transport policy, then validate it once with its endpoint schema.
 * Typed transport/schema failures become client issues; unexpected reader defects propagate as runtime faults.
 *
 * @internal
 */
async function parseInputs(
	operation: EffectiveServiceOperation,
	request: Request,
	parsing: requestWire.RequestParsingOptions | undefined,
): Promise<
	| Readonly<{ readonly success: true; readonly input: ServiceInputValues }>
	| Readonly<{ readonly success: false; readonly issues: readonly requestWire.RequestValidationDetail[] }>
> {
	const input: Partial<Record<endpoint.EndpointInputSource, unknown>> = Object.create(null);
	const issues: requestWire.RequestValidationDetail[] = [];
	const maximumBodyBytes = operation.execution.bodyLimit ?? parsing?.maximumBodyBytes;
	for (const { source, slot } of operation.execution.inputs) {
		let raw: unknown;
		try {
			const inputParsing = endpoint.isInput(slot) ? slot.parsing : undefined;
			raw = await rawInput(source, request, operation.path, {
				...(parsing ?? {}),
				...(inputParsing ?? {}),
				...(maximumBodyBytes === undefined ? {} : { maximumBodyBytes }),
			});
		} catch (error) {
			// Only typed wire failures are safe client validation issues. An arbitrary
			// reader or configuration failure may contain private provider diagnostics;
			// let the operation's Internal response retain its cause outside the body.
			if (!(error instanceof requestWire.RequestTransportError)) throw error;
			issues.push(...requestWire.validationDetails(source, error.issues));
			continue;
		}
		const result = await endpoint.match(endpoint.schemaOf(slot), raw);
		if (!result.success) {
			issues.push(...requestWire.validationDetails(source, result.issues));
			continue;
		}
		input[source] = result.value;
	}
	return issues.length === 0
		? Object.freeze({ success: true, input: Object.freeze(input) })
		: Object.freeze({ success: false, issues: Object.freeze(issues) });
}

/**
 * Accept exact declared response/problem definitions and validate their values before materialization.
 * A raw Response requires explicit rawResponse; undeclared output becomes a framework problem.
 *
 * @internal
 */
async function finalizeResult(
	operation: EffectiveServiceOperation,
	result: ServiceStageResult,
	request: Request,
): Promise<Response> {
	if (result instanceof Response) {
		if (operation.operation.rawResponse) return result;
		return await toResponse(
			problem.create(ServerProblems.UndeclaredResult, {
				instance: new URL(request.url).pathname,
				cause: new TypeError('Raw Response values require rawResponse: true on the operation.'),
			}),
			request,
		);
	}
	if (response.is(result)) {
		const definition = response.definitionOf(result);
		if (!operation.responses.includes(definition)) {
			return await toResponse(
				problem.create(ServerProblems.UndeclaredResult, {
					instance: new URL(request.url).pathname,
					cause: new TypeError(`Undeclared response ${definition.id}.`),
				}),
				request,
			);
		}
		let prepared: response.ResponseResult;
		try {
			prepared = await response.prepare(result);
		} catch (error) {
			if (!(error instanceof SchemaValidationError) && !(error instanceof TypeError)) throw error;
			return await toResponse(
				problem.create(ServerProblems.UndeclaredResult, {
					instance: new URL(request.url).pathname,
					cause: error,
				}),
				request,
			);
		}
		const notModified = operation.responses.find((candidate) => candidate.status === 304 && candidate.mode === 'empty');
		if (notModified !== undefined && response.isNotModified(request, result[2])) {
			return await toResponse(
				response.create(notModified, undefined, {
					headers: response.conditionalHeaders(result[2]),
				}),
				request,
				operation,
			);
		}
		return await toResponse(prepared, request, operation);
	}
	if (problem.is(result)) {
		const definition = problem.definitionOf(result);
		if (!operation.problems.includes(definition) && !FrameworkProblemDefinitions.includes(definition)) {
			return await toResponse(
				problem.create(ServerProblems.UndeclaredResult, {
					instance: new URL(request.url).pathname,
					cause: new TypeError(`Undeclared problem ${definition.id}.`),
				}),
				request,
			);
		}
		return await toResponse(result, request);
	}
	return await toResponse(
		problem.create(ServerProblems.UndeclaredResult, {
			instance: new URL(request.url).pathname,
			cause: new TypeError('Endpoint handler returned neither a declared tuple nor a Response.'),
		}),
		request,
	);
}

/**
 * Materialize a prepared response or problem, attach media/pagination headers, and negotiate Accept.
 * JSON uses bounded inert copying; streaming values retain their own pull and cancellation behavior.
 *
 * @internal
 */
async function toResponse(
	result: response.ResponseResult | problem.ProblemResult,
	request: Request,
	operation?: EffectiveServiceOperation,
	negotiate = true,
): Promise<Response> {
	const resolved = response.is(result)
		? response.finalize(result, {
			url: request.url,
			...(operation === undefined ? {} : { pagination: paginationParameters(operation, result[0]) }),
		})
		: { body: result[0], status: result[1], headers: result[2] };
	let body = resolved.body;
	let headers = resolved.headers;
	if (isAsyncIterable(body)) body = streamFromAsync(body);
	const contentType = responseContentType(result, headers);
	if (contentType !== undefined && !hasHeader(headers, 'Content-Type')) {
		headers = response.mergeHeaders(headers, { 'Content-Type': contentType });
	}
	if (negotiate && response.is(result) && contentType !== undefined && body !== null && body !== undefined) {
		headers = response.mergeHeaders(headers, {
			Vary: response.mergeVary(response.headerValues(headers, 'Vary')[0], 'Accept'),
		});
		try {
			requestWire.negotiateContent(request.headers.get('accept'), [contentType.split(';', 1)[0]!]);
		} catch (error) {
			if (
				error instanceof requestWire.RequestTransportError &&
				error.issues.some((issue) => issue.code === 'not-acceptable')
			) {
				return await toResponse(
					problem.create(ServerProblems.NotAcceptable, {
						detail: `This operation produces ${contentType.split(';', 1)[0]}.`,
						instance: new URL(request.url).pathname,
						extensions: { supported: [contentType.split(';', 1)[0]] },
						headers: { Vary: 'Accept' },
					}),
					request,
					undefined,
					false,
				);
			}
			throw error;
		}
	}
	let bodyInit: BodyInit | null;
	const mode = response.is(result) ? response.definitionOf(result).mode : 'body';
	if (response.isContentlessStatus(resolved.status) || mode === 'empty' || mode === 'redirect') bodyInit = null;
	else if (
		mode !== 'stream' && mode !== 'download' && mode !== 'html' && contentType !== undefined &&
		/^application\/(?:[a-z0-9!#$&^_.+-]+\+)?json(?:\s*;|$)/i.test(contentType)
	) {
		// JSON values are validated before serialization so getters, toJSON, Dates and undefined cannot silently change the wire contract.
		bodyInit = JSON.stringify(json.copy(body));
	} else if (body === null || body === undefined) bodyInit = null;
	else if (
		typeof body === 'string' || body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body) ||
		body instanceof ReadableStream
	) {
		bodyInit = body as BodyInit;
	} else {
		bodyInit = JSON.stringify(body);
	}
	return new Response(bodyInit, {
		status: resolved.status,
		headers: response.toHeaders(headers),
	});
}
export { finalizeResult, parseInputs, toResponse };
