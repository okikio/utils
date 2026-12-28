import type { StandardSchemaV1 } from '@standard-schema/spec';
import * as endpoint from '@okikio/server/endpoint';
import * as response from '@okikio/http/response';
import * as resource from '@okikio/capability/resource';
import * as service from '../../service/mod.ts';
import * as gateway from '../mod.ts';
import { observer } from '../mod.ts';

const Body: StandardSchemaV1<unknown, { ok: boolean }> = {
	'~standard': { version: 1, vendor: 'test', validate: (value) => ({ value: value as { ok: boolean } }) },
};

const Ok = response.ok(Body, { id: 'test:ok', description: 'Successful response.' });

/** Public route mounted by the gateway fixture. */
const Public = endpoint.post({ id: 'test.public', path: '/items', raw: Body, responses: [Ok] });

/** Service routes supplied to the gateway compiler. */
const serviceDefinition = service.define({ id: 'test-service', path: '/api/v1', endpoints: [Public] });

const serviceHandler = endpoint.handler(Public, async () => response.create(Ok, { ok: true }));

/** Executable service shared by the gateway scenarios. */
const compiledService = service.compile(service.implement(serviceDefinition, {
	endpoints: [serviceHandler],
	resources: resource.implementations(),
}));

/** Authentication settings used when composing the gateway. */
const authentication = Object.freeze({ id: 'gateway.authentication', kind: 'authentication' });

/** Assertion contract used by the gateway policy tests. */
const assertion = Object.freeze({ id: 'gateway.assertion', kind: 'authentication' });

/** Observer definition for recording gateway lifecycle events. */
const Observer = observer.define({
	id: 'gateway.telemetry',
	description: 'Records redacted gateway lifecycle events.',
});

/** Build one fresh public policy; individual cases vary only the forwarding option under test and retain the same mounted service. */
function gatewayDefinition(options: Readonly<{
	readonly credentials?: gateway.GatewayCredentialPolicy;
	readonly redirects?: gateway.GatewayRedirectPolicy;
	readonly timeout?: Temporal.Duration;
	readonly observers?: boolean;
	readonly cache?: gateway.GatewayCachePolicy;
}> = {}) {
	return gateway.define({
		id: 'public-gateway',
		services: [gateway.mount(serviceDefinition, { origin: 'http://127.0.0.1:8787' })],
		policies: [gateway.policy({
			id: 'public-policy',
			endpoints: [Public],
			authenticate: authentication,
			assertion,
			bodyLimit: 16,
			cache: options.cache ?? gateway.noStore(),
			...(options.credentials === undefined ? {} : { credentials: options.credentials }),
			...(options.redirects === undefined ? {} : { redirects: options.redirects }),
			...(options.timeout === undefined ? {} : { timeout: options.timeout }),
		})],
		observers: options.observers ? [Observer] : [],
	});
}

/** Bind the gateway test policies to their runtime implementations. */
function adapters() {
	return {
		authenticate: () => ({ headers: { 'x-trusted-actor': 'actor_1' } }),
		assert: () => ({ headers: { 'x-trusted-assertion': 'signed' } }),
	};
}

/** Join test-owned work without erasing its original thrown value. */
function settle<Value>(work: Promise<Value>): Promise<
	| Readonly<{ status: 'fulfilled'; value: Value }>
	| Readonly<{ status: 'rejected'; reason: unknown }>
> {
	return work.then(
		(value) => ({ status: 'fulfilled', value } as const),
		(reason: unknown) => ({ status: 'rejected', reason } as const),
	);
}
export {
	adapters,
	assertion,
	authentication,
	compiledService,
	gatewayDefinition,
	Observer,
	Public,
	serviceDefinition,
	settle,
};
