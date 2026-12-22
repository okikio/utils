/** Types shared by operator route declarations. @module */
import type { ResponseDefinition } from '@okikio/http/response';
import type { JsonReader } from '@okikio/schema';
import type { EndpointDefinition, EndpointOperation, EndpointSchema } from '@okikio/server/endpoint';

/** One operator endpoint with typed wire input and a successful JSON body. */
export type OperatorEndpoint<
	Path extends string,
	Method extends 'get' | 'post',
	Input,
	Output,
> = EndpointDefinition<
	Path,
	Record<never, never>,
	readonly [
		EndpointOperation<
			Method,
			Method extends 'get' ? { query: EndpointSchema<Input, Input> } : { json: EndpointSchema<Input, Input> },
			ResponseDefinition<JsonReader<Output, Output>, 200, 'body'>
		>,
	]
>;
