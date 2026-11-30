import * as recordCore from '@okikio/collection/record';

import type {
	AnyEndpointHandler,
	AnyEndpointHandlerBinding,
	EmptyEndpointHost,
	EndpointDefinition,
	EndpointHandler,
	EndpointHandlerBinding,
	EndpointHandlerSet,
	EndpointInputSlots,
	EndpointMethod,
	EndpointOperation,
	EndpointRequestValues,
} from './types.ts';

/** Bind a complete single-method endpoint directly to its handler. */
export function handler<
	Endpoint extends EndpointDefinition<string, EndpointInputSlots, readonly [EndpointOperation]>,
	Host extends object = EmptyEndpointHost,
	Values extends EndpointRequestValues = EndpointRequestValues,
>(
	endpoint: Endpoint,
	handle: EndpointHandler<Endpoint, Endpoint['operations'][0], Host, Values>,
): EndpointHandlerBinding<Endpoint, Endpoint['operations'][0], Host, Values>;
/** Bind every method of one endpoint through an exhaustive lowercase method map. */
export function handler<
	Endpoint extends EndpointDefinition,
	Host extends object = EmptyEndpointHost,
	Values extends EndpointRequestValues = EndpointRequestValues,
>(
	endpoint: Endpoint,
	handles: HandlerMap<Endpoint, Host, Values>,
): EndpointHandlerSet<Endpoint>;
/** Bind one imported operation from a multi-method endpoint. */
export function handler<
	Endpoint extends EndpointDefinition,
	Operation extends Endpoint['operations'][number],
	Host extends object = EmptyEndpointHost,
	Values extends EndpointRequestValues = EndpointRequestValues,
>(
	endpoint: Endpoint,
	operation: Operation,
	handle: EndpointHandler<Endpoint, Operation, Host, Values>,
): EndpointHandlerBinding<Endpoint, Operation, Host, Values>;
/** Normalize direct, operation-specific, or exhaustive handler authoring. */
export function handler(
	endpoint: EndpointDefinition,
	operationOrHandles: unknown,
	maybeHandle?: unknown,
): EndpointHandlerBinding | AnyEndpointHandlerBinding | EndpointHandlerSet {
	if (isOperation(operationOrHandles)) {
		if (!endpoint.operations.includes(operationOrHandles)) {
			throw new TypeError(
				`Operation ${JSON.stringify(operationOrHandles.id)} does not belong to endpoint ${
					JSON.stringify(endpoint.id)
				}.`,
			);
		}
		if (typeof maybeHandle !== 'function') throw new TypeError('Endpoint handler must be a function.');
		return erasedBinding(endpoint, operationOrHandles, maybeHandle as AnyEndpointHandler);
	}

	if (typeof operationOrHandles === 'function') {
		if (endpoint.operations.length !== 1) {
			throw new TypeError(
				`Endpoint ${JSON.stringify(endpoint.id)} requires an exhaustive method map or explicit operation.`,
			);
		}
		return erasedBinding(endpoint, endpoint.operations[0]!, operationOrHandles as AnyEndpointHandler);
	}

	if (!isHandlerRecord(operationOrHandles)) {
		throw new TypeError('Endpoint handlers require a function or exhaustive method map.');
	}
	const keys = Object.keys(operationOrHandles);
	const expected = new Set(endpoint.operations.map((operation) => operation.method));
	for (const key of keys) {
		if (!expected.has(key as EndpointMethod)) {
			throw new TypeError(
				`Handler map contains undeclared ${key.toUpperCase()} method for ${JSON.stringify(endpoint.id)}.`,
			);
		}
	}
	const bindings: AnyEndpointHandlerBinding[] = [];
	for (const operation of endpoint.operations) {
		const handle = operationOrHandles[operation.method];
		if (typeof handle !== 'function') {
			throw new TypeError(
				`Handler map is missing ${operation.method.toUpperCase()} for ${JSON.stringify(endpoint.id)}.`,
			);
		}
		bindings.push(erasedBinding(endpoint, operation, handle as AnyEndpointHandler));
	}
	return Object.freeze({
		kind: 'endpoint-handlers',
		endpoint,
		bindings: Object.freeze(bindings),
	});
}

/** Compose direct bindings and complete handler sets into one immutable list. */
export type EndpointHandlerEntry = AnyEndpointHandlerBinding | EndpointHandlerSet;
/** One handler entry, or a nested list of entries, that `handlers()` flattens. */
export type EndpointHandlerInput = EndpointHandlerEntry | readonly EndpointHandlerInput[];

/** Flatten handler bindings while rejecting duplicate operation implementations. */
export function handlers(
	...input: readonly EndpointHandlerInput[]
): readonly AnyEndpointHandlerBinding[] {
	const result: AnyEndpointHandlerBinding[] = [];
	const seenBindings = new Map<EndpointDefinition, Map<EndpointOperation, AnyEndpointHandlerBinding>>();
	/** Flatten in order; reusing one binding is harmless, replacing it with another is ambiguous. */
	const visit = (value: EndpointHandlerInput): void => {
		if (isHandlerArray(value)) {
			for (const item of value) visit(item);
			return;
		}
		if (value.kind === 'endpoint-handlers') {
			for (const item of value.bindings) visit(item);
			return;
		}
		let endpointBindings = seenBindings.get(value.endpoint);
		if (!endpointBindings) {
			endpointBindings = new Map();
			seenBindings.set(value.endpoint, endpointBindings);
		}
		const existing = endpointBindings.get(value.operation);
		if (existing && existing !== value) {
			throw new TypeError(
				`Operation ${JSON.stringify(value.operation.id)} has more than one handler binding for endpoint ${
					JSON.stringify(value.endpoint.id)
				}.`,
			);
		}
		if (!existing) {
			endpointBindings.set(value.operation, value);
			result.push(value);
		}
	};
	for (const value of input) visit(value);
	return Object.freeze(result);
}

/** The handler that each HTTP method of an endpoint needs, keyed by method. */
export type HandlerMap<Endpoint extends EndpointDefinition, Host extends object, Values extends EndpointRequestValues> =
	{
		readonly [Method in Endpoint['operations'][number]['method']]: EndpointHandler<
			Endpoint,
			Extract<Endpoint['operations'][number], { readonly method: Method }>,
			Host,
			Values
		>;
	};

/**
 * Erases only generic handler types after exact endpoint identity has already been captured for heterogeneous composition.
 *
 * @internal
 */
function erasedBinding(
	endpoint: EndpointDefinition,
	operation: EndpointOperation,
	handle: AnyEndpointHandler,
): AnyEndpointHandlerBinding {
	return Object.freeze({ kind: 'endpoint-handler', endpoint, operation, handle });
}

/**
 * Recognize nested binding arrays for recursive flattening.
 *
 * @internal
 */
function isHandlerArray(value: EndpointHandlerInput): value is readonly EndpointHandlerInput[] {
	return Array.isArray(value);
}

/**
 * Require an ordinary data record before reading a method-to-handler map.
 *
 * @internal
 */
function isHandlerRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return recordCore.is(value);
}

/**
 * Recognize an operation candidate; handler() then checks exact endpoint membership.
 *
 * @internal
 */
function isOperation(value: unknown): value is EndpointOperation {
	return recordCore.is(value) && value.kind === 'endpoint-operation';
}
