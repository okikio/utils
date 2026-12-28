import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@standard-schema/spec';

import * as endpoint from '@okikio/server/endpoint';
import * as effect from '@okikio/capability/effect';
import * as failure from '@okikio/result/failure';
import * as response from '@okikio/http/response';
import * as resilience from '@okikio/capability/resilience';
import * as problem from '@okikio/http/problem';
import * as resource from '@okikio/capability/resource';
import * as permissions from '@okikio/authz/permission';
import * as service from './mod.ts';
import { observer } from './mod.ts';

/** Supply fixed JSON Schema for compiler fixtures; the cast-only validator is not evidence of runtime input validation. */
function schema<Output>(
	jsonSchema: Readonly<Record<string, unknown>>,
): StandardSchemaV1<unknown, Output> & StandardJSONSchemaV1<unknown, Output> {
	return {
		'~standard': {
			version: 1,
			vendor: 'test',
			validate: (value) => ({ value: value as Output }),
			jsonSchema: { input: () => jsonSchema, output: () => jsonSchema },
		},
	};
}

const WidgetSchema = schema<{ id: string }>({
	type: 'object',
	properties: { id: { type: 'string' } },
	required: ['id'],
});
const WidgetResponse = response.ok(WidgetSchema, { id: 'widgets:detail', description: 'Widget detail.' });
const WidgetRead = effect.define({
	id: 'widgets.read',
	description: 'A widget detail was read.',
	value: WidgetSchema,
});
const ServiceUnavailable = problem.define({
	id: 'widgets:unavailable',
	type: 'https://api.example.invalid/problems/widgets-unavailable',
	status: 503,
	title: 'Widgets unavailable',
	description: 'The widget service is temporarily unavailable.',
});
const RepositoryFailureData = schema<{ reason: string }>({
	type: 'object',
	properties: { reason: { type: 'string' } },
	required: ['reason'],
});
const WidgetRepositoryUnavailable = failure.define({
	id: 'widgets.repository-unavailable',
	description: 'The widget repository could not be acquired.',
	data: RepositoryFailureData,
});
const WidgetRepository = resource.define<{ readonly read: () => { id: string } }>()({
	id: 'widgets.repository',
	description: 'Widget repository.',
	failures: [WidgetRepositoryUnavailable],
});
const GetWidget = endpoint.get({
	id: 'widgets.get',
	path: '/widgets/:widgetId',
	param: schema<{ widgetId: string }>({
		type: 'object',
		properties: { widgetId: { type: 'string' } },
		required: ['widgetId'],
	}),
	resources: [WidgetRepository],
	effects: [WidgetRead],
	problems: [ServiceUnavailable],
	responses: [WidgetResponse],
});
const ReadWidgets = permissions.define({ id: 'widgets:read', description: 'Read widgets.' });
const ReadWidgetsRequirement = permissions.require(ReadWidgets);
const policy = service.policy({
	id: 'widgets.dashboard',
	endpoints: [GetWidget],
	requirements: [ReadWidgetsRequirement],
});
const Diagnostics = observer.define({ id: 'widgets.diagnostics', description: 'Observe widget requests.' });
const definition = service.define({
	id: 'widgets',
	path: '/api/dashboard/v1',
	description: 'Widget APIs.',
	endpoints: [GetWidget],
	policies: [policy],
	observers: [Diagnostics],
});
const handler = endpoint.handler(GetWidget, async ({ resources }) => {
	const repository = await resources.get(WidgetRepository);
	return response.create(WidgetResponse, repository.read());
});
const repository = resource.implement(WidgetRepository, {
	create() {
		return { read: () => ({ id: 'widget_1' }) };
	},
});

describe('service compiler', () => {
	it('requires canonical service paths at definition time', () => {
		expect(() => service.define({ id: 'widgets-double-slash', path: '//api', endpoints: [GetWidget] })).toThrow(
			TypeError,
		);
		expect(() => service.define({ id: 'widgets-trailing-slash', path: '/api/', endpoints: [GetWidget] })).toThrow(
			TypeError,
		);
	});

	it('resolves one authoritative effective operation and manifest', () => {
		const compiled = service.compile(service.implement(definition, {
			endpoints: [handler],
			resources: resource.implementations(repository),
		}));
		expect(compiled.operations).toHaveLength(1);
		expect(compiled.operations[0]?.path).toBe('/api/dashboard/v1/widgets/:widgetId');
		expect(compiled.routePlan.kind).toBe('http-route-plan');
		expect(compiled.operations[0]?.execution.inputs.map((entry) => entry.source)).toEqual(['param']);
		expect(compiled.manifest.routes[0]?.execution.inputs).toEqual(['param']);
		expect(compiled.operations[0]?.requirements).toEqual([ReadWidgetsRequirement]);
		expect(compiled.operations[0]?.effects).toEqual([WidgetRead]);
		expect(compiled.operations[0]?.problems).toContain(ServiceUnavailable);
		expect(compiled.operations[0]?.problems.some((entry) => entry.id === WidgetRepositoryUnavailable.id)).toBe(false);
		expect(compiled.manifest.routes[0]?.endpointId).toBe(GetWidget.id);
		expect(compiled.manifest.routes[0]?.effects).toEqual([WidgetRead.id]);
		expect(compiled.manifest.effects).toEqual([WidgetRead.id]);
		expect(compiled.manifest.observers).toEqual([Diagnostics.id]);
	});

	it('selects exact endpoints whose effective contract requires authentication', () => {
		const Session = Object.freeze({ id: 'widgets.session', kind: 'authentication' });
		const Public = endpoint.get({ id: 'widgets.public', path: '/public', responses: [WidgetResponse] });
		const Private = endpoint.get({ id: 'widgets.private', path: '/private', responses: [WidgetResponse] });
		const AuthenticatedWidgets = service.define({
			id: 'widgets-authenticated',
			path: '/api/v1',
			endpoints: [Public, Private],
			policies: [service.policy({ id: 'widgets.session-policy', endpoints: [Private], authentication: [Session] })],
		});
		expect(service.authenticated(AuthenticatedWidgets)).toEqual([Private]);
	});

	it('fails compilation when exact handler or resource coverage is missing', () => {
		expect(() =>
			service.compile(service.implement(definition, {
				resources: resource.implementations(repository),
			}))
		).toThrow(service.ServiceCompilationError);
		expect(() =>
			service.compile(service.implement(definition, {
				endpoints: [handler],
			}))
		).toThrow(service.ServiceCompilationError);
	});

	it('projects the compiler-resolved route and inherited problem envelope to OpenAPI', async () => {
		const compiled = service.compile(service.implement(definition, {
			endpoints: [handler],
			resources: resource.implementations(repository),
		}));
		const document = await service.openapi(compiled, { title: 'Widgets', version: '1.0.0' });
		const operation = document.paths['/api/dashboard/v1/widgets/{widgetId}']?.get as Record<string, unknown>;
		expect(operation.operationId).toBe('widgetsGet');
		// The policy requirement is projected under the package-owned extension key.
		expect(Array.isArray(operation['x-okikio-requirements'])).toBe(true);
		expect((operation['x-okikio-requirements'] as readonly unknown[]).length).toBe(1);
		expect(Object.keys(operation).filter((key) => key.startsWith('x-'))).toEqual(['x-okikio-requirements']);
		expect(Object.keys(operation.responses as Record<string, unknown>)).toContain('503');
		expect(Object.keys(operation.responses as Record<string, unknown>)).toContain('406');
		const responses = operation.responses as Readonly<Record<string, Readonly<Record<string, unknown>>>>;
		expect('Retry-After' in ((responses['503']?.headers as Readonly<Record<string, unknown>> | undefined) ?? {})).toBe(
			false,
		);
	});

	it('derives content negotiation problems from the effective request and response contract', async () => {
		const Accepted = response.accepted(WidgetSchema, {
			id: 'widgets:accepted',
			description: 'Accepted widget.',
		});
		const CreateWidget = endpoint.post({
			id: 'widgets.create',
			path: '/widgets',
			json: WidgetSchema,
			responses: [Accepted],
		});
		const CreateWidgets = service.define({
			id: 'widgets-write',
			path: '/api/v1',
			endpoints: [CreateWidget],
		});
		const CreateHandler = endpoint.handler(CreateWidget, async ({ input }) => response.create(Accepted, input.json));
		const compiled = service.compile(service.implement(CreateWidgets, { endpoints: [CreateHandler] }));
		const statuses = compiled.operations[0]?.problems.map((entry) => entry.status) ?? [];
		expect(statuses).toContain(406);
		expect(statuses).toContain(415);
		const document = await service.openapi(compiled, { title: 'Widgets', version: '1.0.0' });
		const operation = document.paths['/api/v1/widgets']?.post as Record<string, unknown>;
		const responseStatuses = Object.keys(operation.responses as Record<string, unknown>);
		expect(responseStatuses).toContain('202');
		expect(responseStatuses).toContain('406');
		expect(responseStatuses).toContain('415');
	});

	it('projects idempotency and rate-limit contracts from effective resiliency', async () => {
		const Accepted = response.accepted(WidgetSchema, {
			id: 'widgets:resilient-accepted',
			description: 'Accepted resilient widget.',
		});
		const CreateWidget = endpoint.post({
			id: 'widgets.resilient-create',
			path: '/widgets',
			json: WidgetSchema,
			resiliency: [
				resilience.idempotent(),
				resilience.rateLimit({ limit: 10, window: { minutes: 1 } }),
			],
			responses: [Accepted],
		});
		const ResilientWidgets = service.define({ id: 'widgets-resilient', path: '/api/v1', endpoints: [CreateWidget] });
		const binding = endpoint.handler(CreateWidget, async ({ input }) => response.create(Accepted, input.json));
		const compiled = service.compile(service.implement(ResilientWidgets, { endpoints: [binding] }));
		expect(compiled.manifest.routes[0]?.resiliency).toEqual([
			{
				type: 'idempotency',
				owner: 'adapter',
				stage: 'admission',
				configuration: { header: 'Idempotency-Key', required: true },
			},
			{
				type: 'rate-limit',
				owner: 'adapter',
				stage: 'admission',
				configuration: { limit: 10, window: 'PT1M' },
			},
		]);
		const statuses = compiled.operations[0]?.problems.map((entry) => entry.status) ?? [];
		expect(statuses).toContain(409);
		expect(statuses).toContain(429);
		const document = await service.openapi(compiled, { title: 'Widgets', version: '1.0.0' });
		const operation = document.paths['/api/v1/widgets']?.post as Record<string, unknown>;
		const parameters = operation.parameters as readonly Readonly<Record<string, unknown>>[];
		expect(parameters.some((entry) => entry.in === 'header' && entry.name === 'Idempotency-Key')).toBe(true);
		const responses = operation.responses as Readonly<Record<string, Readonly<Record<string, unknown>>>>;
		expect('Retry-After' in (responses['429']?.headers as Readonly<Record<string, unknown>>)).toBe(true);
	});

	it('snapshots service contributions and reports nested definition conflicts through one compiler error', () => {
		const inherited = problem.define({
			id: 'widgets:conflict',
			type: 'https://api.example.invalid/problems/widgets-conflict-inherited',
			status: 409,
			title: 'Inherited conflict',
			description: 'Inherited conflict definition.',
		});
		const operationProblem = problem.define({
			id: 'widgets:conflict',
			type: 'https://api.example.invalid/problems/widgets-conflict-operation',
			status: 409,
			title: 'Operation conflict',
			description: 'Operation conflict definition.',
		});
		const problems: problem.ProblemDefinition[] = [inherited];
		const NoContent = response.noContent();
		const ConflictingEndpoint = endpoint.get({
			id: 'widgets.conflicting',
			path: '/conflicting',
			problems: [operationProblem],
			responses: [NoContent],
		});
		const ConflictingService = service.define({
			id: 'widgets-conflicting',
			path: '/api',
			endpoints: [ConflictingEndpoint],
			problems,
		});
		problems.push(ServiceUnavailable);
		expect(ConflictingService.problems).toEqual([inherited]);

		const binding = endpoint.handler(ConflictingEndpoint, async () => response.create(NoContent, undefined));
		try {
			service.compile(service.implement(ConflictingService, { endpoints: [binding] }));
			throw new Error('Expected compilation to fail.');
		} catch (error) {
			expect(error).toBeInstanceOf(service.ServiceCompilationError);
			const compilationError = error as service.ServiceCompilationError;
			expect(compilationError.issues.some((entry) => entry.code === 'invalid-definition')).toBe(true);
		}
	});
});

describe('definition-only service compilation', () => {
	it('keeps effective effects, requirements and resource contracts without live bindings', async () => {
		const contract = service.compileDefinition(definition);
		expect(contract.definition).toBe(definition);
		expect(contract.operations[0]!.effects).toContain(WidgetRead);
		expect(contract.operations[0]!.resources).toContain(WidgetRepository);
		expect('handler' in contract.operations[0]!).toBe(false);
		const document = await service.openapi(contract, { title: 'Widgets', version: '1' });
		expect(document.paths['/api/dashboard/v1/widgets/{widgetId}']).toBeDefined();
	});
});
