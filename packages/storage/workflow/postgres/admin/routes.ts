/**
 * Admin routes for a workflow UI, as a plain list that any HTTP framework can serve, plus a Web Fetch handler that
 * serves the list directly.
 *
 * ```text
 * Request ──► match method and path ──► authorize(request, permission) ──► parse input ──► call ──► JSON Response
 *                 404 / 405                   403                            400            409 / 404 / 500
 * ```
 *
 * A read route needs `workflow.read`; a control route needs `workflow.control`. The application decides both in
 * `authorize`, and names the actor of a control in `actor`, so the audit never trusts a name from the request body.
 *
 * @module
 */
import * as schema from '@okikio/schema';
import { ExecutionError, type ReferenceType } from '@okikio/workflow/execution';
import {
	CancelControlBodySchema,
	CancellationSchema,
	controls,
	DrainControlBodySchema,
	DrainResultSchema,
	explain,
	ExplainQuerySchema,
	ExplanationSchema,
	KeyControlBodySchema,
	PromoteBodySchema,
	PromotionSchema,
	RerunResultSchema,
	RevisionSchema,
	RunControlBodySchema,
	RunControlSchema,
	ScopeControlBodySchema,
} from './endpoints.ts';
import { Query, reads, View } from './read-endpoints.ts';
import type { Inspector } from '../inspect/mod.ts';
import type { Store } from '../store.ts';
import { DispatchesQuerySchema, PageSchema, QueueQuerySchema, RunQuerySchema, ScopesQuerySchema } from './schemas.ts';

/** What a route needs the caller to be allowed to do. */
export type PermissionType = 'workflow.read' | 'workflow.control';

/** One admin route. Authorize the caller before passing raw input to `handle`. */
export interface RouteType {
	/** `GET` reads its input from the query string; `POST` reads a JSON body. */
	readonly method: 'GET' | 'POST';
	/** The path below the mount point, such as `/scopes`. */
	readonly path: string;
	/** The permission the caller needs. */
	readonly permission: PermissionType;
	/** One line for a UI or API listing. */
	readonly summary: string;
	/** The schema for documentation and validation tools. The handler parses the raw input itself. */
	readonly input: schema.Reader<unknown, unknown>;
	/** Validate the query or JSON body and run the route. Supply the authenticated actor for controls. */
	readonly handle: (raw: unknown, actor: string) => Promise<unknown>;
}

/** What the routes call. */
export interface AdminOptionsType {
	/** The inspector of the namespace the routes serve. */
	readonly inspector: Inspector;
	/** The store of the same namespace. */
	readonly store:
		& Pick<
			Store,
			'namespace' | 'configureScope' | 'configureConstraint' | 'drainHost' | 'rerun' | 'promote' | 'cancelWhere'
		>
		& Required<Pick<Store, 'pause' | 'resume'>>;
}

/** Each callback consumes only the value its own schema produced, even in a list of different routes. */
function route<Input>(
	method: RouteType['method'],
	path: string,
	permission: PermissionType,
	summary: string,
	input: schema.Reader<Input, unknown>,
	handle: (input: Input, actor: string) => Promise<unknown>,
): RouteType {
	return Object.freeze({
		method,
		path,
		permission,
		summary,
		input,
		async handle(raw: unknown, actor: string) {
			return await handle(input.parse(raw), actor);
		},
	});
}

/** Invalid store results are server failures. Never report them as malformed caller input. */
function output<Value>(schema: schema.Reader<Value, unknown>, value: unknown): Value {
	try {
		return schema.parse(value);
	} catch (error) {
		throw new Error('Invalid operator response.', { cause: error });
	}
}

/** Attach the server-owned namespace after validating the public run reference. */
function controlReference(input: schema.Output<typeof RunControlBodySchema>['ref'], namespace: string): ReferenceType {
	const { id, scope, kind, definition, version } = input;
	return { namespace, id, scope, definition: { kind, id: definition, version } };
}

/** Validate its wire shape before applying the query decoder's defaults and text conversions. */
function query<Wire, Value>(
	wire: schema.Reader<Wire, unknown>,
	read: schema.Reader<Value, unknown>,
): schema.Reader<Value, unknown> {
	return schema.define((raw) => read.parse(wire.parse(raw)));
}

/** Build the admin routes of one namespace. Nothing runs until a route is called. */
export function routes(options: AdminOptionsType): readonly RouteType[] {
	const { inspector, store } = options;
	const read = 'workflow.read', control = 'workflow.control';
	const runQuery = RunQuerySchema(store.namespace);
	return Object.freeze([
		route(
			'GET',
			reads.scopes.path,
			read,
			'Scope policies and live counts',
			query(Query.scopes, ScopesQuerySchema),
			async (q) => output(View.scopes, await inspector.scopes(q)),
		),
		route(
			'GET',
			reads.constraints.path,
			read,
			'Constraint keys and live claims',
			query(Query.page, PageSchema),
			async (q) => output(View.constraints, await inspector.constraints(q)),
		),
		route(
			'GET',
			reads.capacity.path,
			read,
			'Capacity units per owner',
			query(Query.page, PageSchema),
			async (q) => output(View.capacity, await inspector.capacity(q)),
		),
		route(
			'GET',
			reads.hosts.path,
			read,
			'Registered hosts and their claims',
			query(Query.page, PageSchema),
			async (q) => output(View.hosts, await inspector.hosts(q)),
		),
		route(
			'GET',
			reads.queue.path,
			read,
			'Runs of one scope',
			query(Query.queue, QueueQuerySchema),
			async (q) => output(View.queue, await inspector.queue(q)),
		),
		route(
			'GET',
			reads.dispatches.path,
			read,
			'Claims per minute of a scope',
			query(Query.dispatches, DispatchesQuerySchema),
			async (q) => output(View.dispatches, await inspector.dispatches(q)),
		),
		route(
			'GET',
			reads.inspect.path,
			read,
			'One run and its jobs',
			query(Query.inspect, runQuery),
			async (q) => output(View.inspect, await inspector.inspect(q.ref)),
		),
		route(
			'GET',
			explain.path,
			read,
			'Why one job is or is not claimed',
			ExplainQuerySchema,
			async (q) => output(ExplanationSchema, await inspector.explain(controlReference(q, store.namespace), q.job)),
		),
		route(
			'POST',
			controls.configureScope.path,
			control,
			'Save a scope policy',
			ScopeControlBodySchema,
			async (b, actor) =>
				output(
					RevisionSchema,
					await store.configureScope(b.scope, b.policy ?? {}, { actor, reason: b.reason, ...revision(b.revision) }),
				),
		),
		route(
			'POST',
			controls.configureConstraint.path,
			control,
			'Save a key policy',
			KeyControlBodySchema,
			async (b, actor) =>
				output(
					RevisionSchema,
					await store.configureConstraint(b.key, b.policy ?? {}, { actor, reason: b.reason, ...revision(b.revision) }),
				),
		),
		route(
			'POST',
			controls.drain.path,
			control,
			'Stop new claims on a host',
			DrainControlBodySchema,
			async (b, actor) => output(DrainResultSchema, await store.drainHost(b.id, { actor, reason: b.reason })),
		),
		route(
			'POST',
			controls.pause.path,
			control,
			'Pause a run',
			RunControlBodySchema,
			async (b, actor) =>
				output(
					RunControlSchema,
					await store.pause(controlReference(b.ref, store.namespace), {
						actor,
						reason: b.reason,
						revision: b.revision ?? 0,
					}),
				),
		),
		route(
			'POST',
			controls.resume.path,
			control,
			'Resume a run',
			RunControlBodySchema,
			async (b, actor) =>
				output(
					RunControlSchema,
					await store.resume(controlReference(b.ref, store.namespace), {
						actor,
						reason: b.reason,
						revision: b.revision ?? 0,
					}),
				),
		),
		route(
			'POST',
			controls.rerun.path,
			control,
			'Run an ended root run again',
			RunControlBodySchema,
			async (b, actor) =>
				output(
					RerunResultSchema,
					await store.rerun(controlReference(b.ref, store.namespace), {
						actor,
						reason: b.reason,
						...revision(b.revision),
					}),
				),
		),
		route(
			'POST',
			controls.promote.path,
			control,
			'Move a ready job to another band',
			PromoteBodySchema,
			async (b, actor) =>
				output(
					PromotionSchema,
					await store.promote(controlReference(b.ref, store.namespace), b.job, b.band, {
						actor,
						reason: b.reason,
						...revision(b.revision),
					}),
				),
		),
		route(
			'POST',
			controls.cancel.path,
			control,
			'Cancel the runs that match a filter',
			CancelControlBodySchema,
			async (b, actor) =>
				output(
					CancellationSchema,
					await store.cancelWhere(b.filter, {
						actor,
						reason: b.reason,
						limit: b.limit,
						...(b.dryRun ? { dryRun: true } : {}),
					}),
				),
		),
	]);
}

function revision(value: number | undefined): { revision?: number } {
	return value === undefined ? {} : { revision: value };
}

/** What the application decides for the Fetch handler. */
export interface AccessType {
	/** Whether the request may use a route that needs `permission`. Return `false` for a 403 response. */
	readonly authorize: (request: Request, permission: PermissionType) => boolean | Promise<boolean>;
	/** Who makes a control request, for the audit. Called only after `authorize` allowed a control route. */
	readonly actor: (request: Request) => string | Promise<string>;
}

/** Status codes of the execution errors a route can raise. Others are 500 with no detail. */
const statuses: Readonly<Record<string, number>> = {
	control_conflict: 409,
	control_closed: 409,
	not_found: 404,
	inspection_reference: 404,
	reference_conflict: 404,
	inspection_cursor: 400,
	activity_scope: 400,
};

function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** The error response of a failed route: the code and message of a known error, nothing for others. */
function failure(error: unknown): Response {
	if (error instanceof ExecutionError) {
		const status = statuses[error.code];
		if (status !== undefined) return json(status, { error: error.code, message: error.message });
	}
	// Schema failures are `TypeError`s; a bad policy value is a `RangeError`.
	if (error instanceof TypeError || error instanceof RangeError) {
		return json(400, { error: 'invalid_input', message: (error as Error).message });
	}
	return json(500, { error: 'internal' });
}

/**
 * Serve a route list as a Web Fetch handler. Paths are matched exactly, so mount the handler under a prefix with a
 * framework that strips the prefix, such as Hono's `app.mount('/admin', handler)`.
 */
export function handler(list: readonly RouteType[], access: AccessType): (request: Request) => Promise<Response> {
	return async (request) => {
		const url = new URL(request.url);
		const matches = list.filter((item) => item.path === url.pathname);
		if (matches.length === 0) return json(404, { error: 'not_found' });
		const found = matches.find((item) => item.method === request.method);
		if (found === undefined) {
			return new Response(null, { status: 405, headers: { allow: matches.map((item) => item.method).join(', ') } });
		}
		try {
			if (!(await access.authorize(request, found.permission))) return json(403, { error: 'forbidden' });
			if (found.method === 'GET' && new Set(url.searchParams.keys()).size !== url.searchParams.size) {
				return json(400, { error: 'invalid_input', message: 'Each query parameter must appear at most once.' });
			}
			const raw = found.method === 'GET' ? Object.fromEntries(url.searchParams) : await request.json();
			const actor = found.permission === 'workflow.control' ? await access.actor(request) : '';
			return json(200, await found.handle(raw, actor));
		} catch (error) {
			if (error instanceof SyntaxError) return json(400, { error: 'invalid_json' });
			return failure(error);
		}
	};
}
