import * as endpoint from '../endpoint/mod.ts';
import * as resource from '@okikio/capability/resource';

import type { ServiceDefinition, ServiceImplementation, ServiceImplementationInput } from './types.ts';

/** Bind endpoint handlers, middleware and resources for a custom host. For endpoints alone use service.open. */
export function implement<
	Definition extends ServiceDefinition,
	Host extends object = import('../endpoint/mod.ts').EmptyEndpointHost,
>(
	definition: Definition,
	input: ServiceImplementationInput<Host>,
): ServiceImplementation<Definition, Host> {
	const endpointBindings = endpoint.handlers(...(input.endpoints ?? []));
	const middleware = Object.freeze([...(input.middleware ?? [])]);
	const resources = input.resources ?? resource.implementations();
	return Object.freeze({
		kind: 'service-implementation',
		definition,
		endpoints: endpointBindings,
		middleware,
		resources,
		...(input.hostType !== undefined ? { hostType: input.hostType } : {}),
	});
}
