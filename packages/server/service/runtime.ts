/** Build the service runtime: it parses inputs, runs one operation through its stages and turns the result into a response. The stages live in `resources.ts`, `requests.ts`, `body.ts` and `stages.ts`. @module */
import * as http from '../http/mod.ts';
import * as context from '@okikio/context';
import * as problem from '@okikio/http/problem';
import type { ResourceCollection } from '@okikio/capability/resource';
import * as resource from '@okikio/capability/resource';
import { ServerProblems } from '../problems.ts';
import type { CompiledService, CreateServiceOptions, ServiceRequestValues, ServiceRuntime } from './types.ts';
import { observerIndex, prepareResourceEnvelopes, validateRuntimeAdapters } from './resources.ts';
import { compareServiceRoutes } from './requests.ts';
import { observeOperation } from './operation.ts';

export { ServiceRuntimeConfigurationError } from './resources.ts';

/**
 * Create a Fetch application from a checked service plan, without opening a port.
 *
 * Pass application-owned clients through `options.host`; the runtime borrows them.
 * Its Context owns cancellation and the lazy collection owns resources constructed
 * by declared factories. Consume or cancel response bodies, then await disposal
 * to join owned cleanup. An empty host is sufficient when no factory needs clients.
 * An unread incoming body remains borrowed: request teardown starts cancellation
 * without waiting for its source's asynchronous cleanup.
 */
export function create<Host extends object, Values extends ServiceRequestValues = ServiceRequestValues>(
	compiled: CompiledService<import('./types.ts').ServiceDefinition, Host>,
	options: CreateServiceOptions<Host, Values>,
): ServiceRuntime {
	validateRuntimeAdapters(compiled, options.adapters);
	const observers = observerIndex(compiled.definition.observers, options.observers ?? []);
	const resourceEnvelopes = prepareResourceEnvelopes(compiled.operations);
	const serviceContext = context.create({
		id: `service:${compiled.definition.id}`,
		...(options.instrument === undefined ? {} : { instrument: options.instrument }),
	});
	let resources: ResourceCollection;
	try {
		resources = resource.create(compiled.implementation.resources, {
			...(options.environment !== undefined ? { environment: options.environment } : {}),
			...(options.source !== undefined ? { source: options.source } : {}),
			host: options.host,
			ctx: serviceContext,
			...(options.adapters?.requirements === undefined ? {} : { requirements: options.adapters.requirements }),
		});
	} catch (error) {
		void serviceContext[Symbol.asyncDispose]();
		throw error;
	}
	const middlewareByDefinition = new Map(
		compiled.implementation.middleware.map((handler) => [handler.definition, handler] as const),
	);
	let disposed = false;
	const routes = Object.freeze(
		compiled.operations.map((operation) =>
			Object.freeze({
				method: operation.method.toUpperCase(),
				path: operation.path,
				handler(request: Request) {
					if (disposed) return new Response('Service runtime is disposed.', { status: 503 });
					return observeOperation(
						operation,
						request,
						resources,
						serviceContext,
						middlewareByDefinition,
						resourceEnvelopes,
						observers,
						options,
					);
				},
			})
		).sort(compareServiceRoutes),
	);
	const app = http.create({
		routes: routes.map((route) => http.route(route.method, route.path, route.handler)),
		notFound: (request) =>
			http.problemResponse(problem.create(ServerProblems.NotFound, {
				instance: new URL(request.url).pathname,
			})),
	});

	return Object.freeze({
		routes,
		resources,
		fetch(request: Request) {
			if (disposed) return new Response('Service runtime is disposed.', { status: 503 });
			return app.fetch(request);
		},
		/**
		 * Releases owned state and waits for cleanup completion when used with `await using`.
		 *
		 * @internal
		 */
		async [Symbol.asyncDispose]() {
			if (disposed) return;
			disposed = true;
			try {
				await resources[Symbol.asyncDispose]();
			} finally {
				await serviceContext[Symbol.asyncDispose]();
			}
		},
	});
}
