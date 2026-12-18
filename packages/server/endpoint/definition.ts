import * as recordCore from '@okikio/collection/record';
import { pathParameters } from './path.ts';
import type { ProblemDefinition } from '@okikio/http/problem';
import type {
	DefinedEndpointOperation,
	EndpointDefinition,
	EndpointDefinitionInput,
	EndpointDefinitionProblems,
	EndpointDefinitionResources,
	EndpointInput,
	EndpointInputSlots,
	EndpointMethod,
	EndpointOperationInput,
	EndpointOperationProblems,
	EndpointOperationResources,
	EndpointResourceDefinition,
	EndpointSchema,
	PickEndpointInputSlots,
	SingleMethodEndpointInput,
} from './types.ts';
import {
	assertBodyCompatibility,
	assertId,
	assertPath,
	assertSchema,
	camelOperationId,
	pickContributions,
	pickDocumentation,
	pickInputs,
} from './construction.ts';

const methods = Object.freeze(
	[
		'get',
		'post',
		'put',
		'patch',
		'delete',
		'options',
		'head',
	] as const satisfies readonly EndpointMethod[],
);

/** Add transport documentation to a first-class Standard Schema value. */
export function input<const Schema extends EndpointSchema>(
	schema: Schema,
	metadata: Omit<EndpointInput<Schema>, 'kind' | 'schema'> = {},
): EndpointInput<Schema> {
	assertSchema(schema);
	recordCore.assert(metadata, 'endpoint input metadata');
	return Object.freeze({
		kind: 'endpoint-input',
		schema,
		...metadata,
		...(metadata.examples ? { examples: Object.freeze([...metadata.examples]) } : {}),
		...(metadata.parsing ? { parsing: Object.freeze({ ...metadata.parsing }) } : {}),
	});
}

/** Define one path-independent HTTP method operation. */
export function defineOperation<
	const Method extends EndpointMethod,
	const Input extends EndpointOperationInput,
>(method: Method, definition: Input): DefinedEndpointOperation<Method, Input> {
	recordCore.assert(definition, 'endpoint operation definition');
	assertId(definition.id, 'operation');
	if (!methods.includes(method)) throw new TypeError(`Unsupported endpoint method ${JSON.stringify(method)}.`);
	const inputs = pickInputs<Input>(definition);
	assertBodyCompatibility(method, inputs);
	return Object.freeze({
		...pickContributions(definition),
		...pickDocumentation(definition, definition.operationId ?? camelOperationId(definition.id)),
		kind: 'endpoint-operation',
		id: definition.id,
		description: definition.description,
		method,
		operationId: definition.operationId ?? camelOperationId(definition.id),
		inputs,
		rawResponse: definition.rawResponse ?? false,
	}) as DefinedEndpointOperation<Method, Input>;
}

/** Define a multi-method endpoint path. */
export function define<
	const Input extends EndpointDefinitionInput,
>(definition: Input): EndpointDefinition<
	Input['path'],
	PickEndpointInputSlots<Input>,
	Input['operations'],
	EndpointDefinitionResources<Input>,
	EndpointDefinitionProblems<Input>
> {
	recordCore.assert(definition, 'endpoint definition');
	assertId(definition.id, 'endpoint');
	assertPath(definition.path);
	if (definition.operations.length === 0) throw new TypeError('An endpoint must define at least one operation.');
	const seen = new Set<EndpointMethod>();
	for (const operation of definition.operations) {
		if (seen.has(operation.method)) {
			throw new TypeError(`Endpoint ${JSON.stringify(definition.id)} defines ${operation.method.toUpperCase()} twice.`);
		}
		seen.add(operation.method);
	}
	const inputs = pickInputs<Input>(definition);
	if (pathParameters(definition.path).length > 0 && (inputs as EndpointInputSlots).param === undefined) {
		throw new TypeError(`Endpoint ${JSON.stringify(definition.id)} has route parameters but no param schema.`);
	}
	return Object.freeze({
		...pickContributions(definition),
		...pickDocumentation(definition),
		kind: 'endpoint',
		id: definition.id,
		description: definition.description,
		path: definition.path,
		inputs,
		operations: Object.freeze([...definition.operations]),
	}) as EndpointDefinition<
		Input['path'],
		PickEndpointInputSlots<Input>,
		Input['operations'],
		EndpointDefinitionResources<Input>,
		EndpointDefinitionProblems<Input>
	>;
}

/** Concrete endpoint definition produced by one HTTP-method convenience operation. */
export type SingleEndpointDefinition<
	Method extends EndpointMethod,
	Path extends string,
	Input extends SingleMethodEndpointInput<Path>,
> = EndpointDefinition<
	Path,
	PickEndpointInputSlots<Pick<Input, 'param'>>,
	readonly [DefinedEndpointOperation<Method, Input>],
	EndpointResourceDefinition,
	ProblemDefinition
>;

/**
 * Build the single-method convenience declaration from one authored object.
 * Path parameters belong to the endpoint; method-specific inputs and results
 * belong to its one operation. Their imported definition identities are retained.
 *
 * @internal
 */
function single<
	const Method extends EndpointMethod,
	const Path extends string,
	const Input extends SingleMethodEndpointInput<Path>,
>(method: Method, definition: Input): SingleEndpointDefinition<Method, Path, Input> {
	assertPath(definition.path);
	if (pathParameters(definition.path).length > 0 && definition.param === undefined) {
		throw new TypeError(`Endpoint ${JSON.stringify(definition.id)} has route parameters but no param schema.`);
	}
	const operation = defineOperation(method, definition);
	const pathInputs = definition.param === undefined
		? Object.freeze(Object.create(null))
		: Object.freeze({ param: definition.param });
	return Object.freeze({
		kind: 'endpoint',
		id: definition.id,
		...(definition.description !== undefined ? { description: definition.description } : {}),
		...(definition.summary !== undefined ? { summary: definition.summary } : {}),
		...(definition.tags !== undefined ? { tags: Object.freeze([...definition.tags]) } : {}),
		...(definition.deprecated !== undefined ? { deprecated: definition.deprecated } : {}),
		...(definition.internal !== undefined ? { internal: definition.internal } : {}),
		path: definition.path,
		inputs: pathInputs,
		operations: Object.freeze([operation] as const),
	}) as EndpointDefinition<
		Path,
		PickEndpointInputSlots<Pick<Input, 'param'>>,
		readonly [DefinedEndpointOperation<Method, Input>],
		EndpointOperationResources<Input>,
		EndpointOperationProblems<Input>
	>;
}

/** Define a complete `GET` endpoint. */
export const get = <const Path extends string, const Input extends SingleMethodEndpointInput<Path>>(
	definition: Input,
): SingleEndpointDefinition<'get', Path, Input> => single('get', definition);
/** Define a complete `POST` endpoint. */
export const post = <const Path extends string, const Input extends SingleMethodEndpointInput<Path>>(
	definition: Input,
): SingleEndpointDefinition<'post', Path, Input> => single('post', definition);
/** Define a complete `PUT` endpoint. */
export const put = <const Path extends string, const Input extends SingleMethodEndpointInput<Path>>(
	definition: Input,
): SingleEndpointDefinition<'put', Path, Input> => single('put', definition);
/** Define a complete `PATCH` endpoint. */
export const patch = <const Path extends string, const Input extends SingleMethodEndpointInput<Path>>(
	definition: Input,
): SingleEndpointDefinition<'patch', Path, Input> => single('patch', definition);
/** Define a complete `DELETE` endpoint. */
export const del = <const Path extends string, const Input extends SingleMethodEndpointInput<Path>>(
	definition: Input,
): SingleEndpointDefinition<'delete', Path, Input> => single('delete', definition);
/** Define a complete `OPTIONS` endpoint. */
export const options = <const Path extends string, const Input extends SingleMethodEndpointInput<Path>>(
	definition: Input,
): SingleEndpointDefinition<'options', Path, Input> => single('options', definition);
/** Define a complete `HEAD` endpoint. */
export const head = <const Path extends string, const Input extends SingleMethodEndpointInput<Path>>(
	definition: Input,
): SingleEndpointDefinition<'head', Path, Input> => single('head', definition);

/**
 * Capture one HTTP method so operation.get/post/etc. share definition validation.
 *
 * @internal
 */
function bindMethod<const Method extends EndpointMethod>(
	method: Method,
): <const Input extends EndpointOperationInput>(definition: Input) => DefinedEndpointOperation<Method, Input> {
	return <const Input extends EndpointOperationInput>(definition: Input) => defineOperation(method, definition);
}

/** Path-independent operation constructors. */
export const operation: Readonly<
	{
		define: <const Method extends EndpointMethod, const Input extends EndpointOperationInput>(
			definition: Input & { readonly method: Method },
		) => DefinedEndpointOperation<Method, Input & { readonly method: Method }>;
		get: <const Input extends EndpointOperationInput>(definition: Input) => DefinedEndpointOperation<'get', Input>;
		post: <const Input extends EndpointOperationInput>(definition: Input) => DefinedEndpointOperation<'post', Input>;
		put: <const Input extends EndpointOperationInput>(definition: Input) => DefinedEndpointOperation<'put', Input>;
		patch: <const Input extends EndpointOperationInput>(definition: Input) => DefinedEndpointOperation<'patch', Input>;
		delete: <const Input extends EndpointOperationInput>(
			definition: Input,
		) => DefinedEndpointOperation<'delete', Input>;
		options: <const Input extends EndpointOperationInput>(
			definition: Input,
		) => DefinedEndpointOperation<'options', Input>;
		head: <const Input extends EndpointOperationInput>(definition: Input) => DefinedEndpointOperation<'head', Input>;
	}
> = Object.freeze({
	define: <const Method extends EndpointMethod, const Input extends EndpointOperationInput>(
		definition: Input & { readonly method: Method },
	): DefinedEndpointOperation<Method, Input & { readonly method: Method }> =>
		defineOperation(definition.method, definition),
	get: bindMethod('get'),
	post: bindMethod('post'),
	put: bindMethod('put'),
	patch: bindMethod('patch'),
	delete: bindMethod('delete'),
	options: bindMethod('options'),
	head: bindMethod('head'),
});
export { compose, document, group, match, select, validate } from './composition.ts';
export { isInput, schemaOf } from './construction.ts';
