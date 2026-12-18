import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import * as effect from '@okikio/capability/effect';
import * as permissions from '@okikio/authz/permission';
import type { ActivityAttemptControl, ActivityAttemptType, EngineProvider } from '@okikio/workflow';
import * as activity from '../../mod.ts';
import * as engine from '../../engine.ts';
import * as duplex from '../duplex.ts';

/** Engine identity selected for these activity tests. */
const Engine = engine.define({ id: 'duplex.test' });

/** Permission required to save the test value. */
const Write = permissions.define({ id: 'duplex.write', target: schema.string() });

/** Effect published after a successful fixture save. */
const Stored = effect.define({ id: 'duplex.stored', value: codec.identity(schema.string()) });

/** Save operation used to test provider behavior. */
const Save = activity.define({
	id: 'duplex.save',
	version: '1',
	input: codec.identity(schema.string()),
	result: codec.identity(schema.string()),
	placement: engine.require(Engine),
	requirements: [permissions.require(Write)],
	effects: [Stored],
});

const credentials = { authorization: 'Bearer duplex-test' };

/** Authenticate a simulated duplex client. */
const authenticate = (request: Request) => request.headers.get('authorization') === credentials.authorization;

/** Check the simulated client's permissions for this request. */
const authorize = (_request: Request, value: ActivityAttemptType) =>
	value.claimId === 'claim' && value.generation === 1;

/** Empty callback for tests that do not need an observer. */
const noop: ActivityAttemptControl = { async heartbeat() {} };

/** An actual Scheduler-shaped fence, including the durable origin identity. */
function attempt(ctx: context.Context): ActivityAttemptType {
	return {
		jobId: 'job',
		claimId: 'claim',
		attempt: 1,
		generation: 1,
		activityId: Save.id,
		activityVersion: Save.version,
		engineId: Engine.id,
		registrationId: 'registration',
		hostId: 'host',
		admitted: true,
		origin: {
			workflowId: 'workflow',
			workflowVersion: '1',
			runId: 'run',
			instructionPath: '0',
			instructionFingerprint: 'fingerprint',
		},
		context: context.snapshot(ctx),
		input: 'saved',
	};
}

/** Deferred ownership transitions keep races deterministic without sleeping. */
function gate() {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

/** Create a client for the duplex transport fixture. */
function client(url: string, options: duplex.Options = {}) {
	return duplex.create({
		engine: Engine,
		activities: [Save],
		url,
		headers: () => credentials,
		allowLoopbackHttp: true,
		...options,
	});
}

/** Create the provider used to handle duplex requests. */
function provider(run: EngineProvider['run']): EngineProvider {
	return { activities: [Save], run };
}

/** Raw control messages test replay protection independently of the client implementation. */
function request(value: unknown, operation: string) {
	return new Request('https://example.test/attempt', {
		method: 'POST',
		body: JSON.stringify(value),
		headers: {
			...credentials,
			'content-type': 'application/json',
			'x-okikio-activity-version': '2',
			'x-okikio-activity-operation': operation,
		},
	});
}
export { attempt, authenticate, authorize, client, Engine, gate, noop, provider, request, Save, Stored, Write };
