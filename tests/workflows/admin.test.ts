/**
 * Admin routes mounted in a Hono app: each route checks its permission first, takes its input from the query or the
 * body, names the actor from the application, and maps known errors to status codes.
 */
import { after, before, describe, it } from 'node:test';
import { expect } from '@std/expect';
import { Hono } from 'hono';
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as admin from '@okikio/storage/workflow/postgres/admin';
import * as workflow from '@okikio/workflow';
import { encode, identity } from '@okikio/workflow/execution';
import { Policy, Work } from './scenarios/execution.ts';

const url = process.env.UTILS_WORKFLOW_TEST_DATABASE_URL;
if (!url) throw new Error('Admin route checks require an explicit disposable PostgreSQL database.');
const sql = postgresjs(url, { max: 10, onnotice() {} });
before(async () => {
	await postgres.migrate({ database: sql });
});
after(async () => {
	await sql.end({ timeout: 2 });
});

const policy = workflow.PolicySchema.parse({ ...Policy, limits: { ...Policy.limits, pendingRoots: 10_000 } });

/** A Hono app with the admin routes under `/admin`. The `role` header stands in for the application's session. */
function app(store: postgres.Store) {
	const inspector = postgres.inspector({ database: sql, namespace: store.namespace });
	const server = new Hono();
	server.mount(
		'/admin',
		admin.handler(admin.routes({ inspector, store }), {
			authorize: (request, permission) => {
				const role = request.headers.get('role');
				return role === 'operator' || (role === 'viewer' && permission === 'workflow.read');
			},
			actor: (request) => request.headers.get('user') ?? 'unknown',
		}),
	);
	return (path: string, init: RequestInit & { role?: string } = {}) =>
		server.fetch(
			new Request(`https://ops.invalid/admin${path}`, {
				...init,
				headers: { role: init.role ?? 'operator', user: 'ana', 'content-type': 'application/json' },
			}),
		);
}

describe('admin routes', () => {
	it('lets a custom adapter pass raw input directly and rejects invalid fields before a write', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const inspector = postgres.inspector({ database: sql, namespace });
		const routes = admin.routes({ store, inspector });
		const save = routes.find((route) => route.path === '/scopes/configure')!;
		const raw: unknown = { scope: 'acme', policy: { paused: true }, reason: 'Maintenance' };
		await expect(save.handle({ scope: 'acme', policy: { paused: true } }, 'ana')).rejects.toThrow(TypeError);
		expect((await inspector.scopes()).items).toEqual([]);
		expect(await save.handle(raw, 'ana')).toEqual({ revision: 0 });
		const queue = routes.find((route) => route.path === '/queue')!;
		expect(await queue.handle({ scope: 'acme', states: 'ready,blocked', limit: '1' }, '')).toMatchObject({
			scope: 'acme',
		});
		await expect(queue.handle({ scope: 'acme', states: 'unknown' }, '')).rejects.toThrow(TypeError);
	});

	it('serves reads to a viewer and refuses controls without the control permission', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const call = app(store);
		await store.configureScope('acme', { weight: 2000 });

		const read = await call('/scopes?prefix=acme&limit=10', { role: 'viewer' });
		expect(read.status).toBe(200);
		expect((await read.json()).items[0]).toMatchObject({ path: 'acme', weight: 2000 });

		const body = JSON.stringify({ scope: 'acme', policy: { paused: true }, reason: 'Incident 42' });
		expect((await call('/scopes/configure', { method: 'POST', body, role: 'viewer' })).status).toBe(403);
		expect((await call('/scopes', { role: 'nobody' })).status).toBe(403);
		expect((await call('/missing')).status).toBe(404);
		const wrong = await call('/scopes', { method: 'POST', body: '{}' });
		expect(wrong.status).toBe(405);
		expect(wrong.headers.get('allow')).toBe('GET');
	});

	it('runs a control with the actor from the application and reports conflicts as 409', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const call = app(store);
		const configure = (revision: number) =>
			call('/scopes/configure', {
				method: 'POST',
				body: JSON.stringify({ scope: 'acme', policy: { maxActive: 2 }, reason: 'Limit a noisy tenant', revision }),
			});
		const saved = await configure(0);
		expect(saved.status).toBe(200);
		expect(await saved.json()).toEqual({ revision: 0 });
		expect(await (await configure(0)).json()).toEqual({ revision: 1 });
		const stale = await configure(0);
		expect(stale.status).toBe(409);
		expect((await stale.json()).error).toBe('control_conflict');
		const [row] = await sql<{ actor: string }[]>`
			select actor from utils_workflow.changes where namespace = ${namespace} limit 1`;
		expect(row!.actor).toBe('ana');
	});

	it('rejects unknown fields, bad JSON and bad values with 400', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const call = app(store);
		expect((await call('/scopes?prefixx=a')).status).toBe(400);
		expect((await call('/runs/cancel', { method: 'POST', body: '{' })).status).toBe(400);
		const actor = JSON.stringify({ scope: 'acme', policy: {}, reason: 'x', actor: 'mallory' });
		expect((await call('/scopes/configure', { method: 'POST', body: actor })).status).toBe(400);
		const weight = JSON.stringify({ scope: 'acme', policy: { weight: 0 }, reason: 'x' });
		expect((await call('/scopes/configure', { method: 'POST', body: weight })).status).toBe(400);
	});

	it('explains a job and cancels runs with a dry run first', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const call = app(store);
		const ref = await store.accept({
			definition: identity(Work),
			input: encode({ value: 1 }, 1024),
			policy,
			scope: 'acme',
			key: 'one',
		});
		const job = (await postgres.inspector({ database: sql, namespace }).inspect(ref)).jobs[0]!.id;
		const query = new URLSearchParams({
			id: ref.id,
			scope: ref.scope,
			kind: ref.definition.kind,
			definition: ref.definition.id,
			version: ref.definition.version,
			job,
		});
		const explained = await call(`/runs/explain?${query}`, { role: 'viewer' });
		expect(explained.status).toBe(200);
		expect((await explained.json()).checks.length).toBe(8);

		const cancel = async (dryRun: boolean) =>
			(await call('/runs/cancel', {
				method: 'POST',
				body: JSON.stringify({ filter: { scope: 'acme' }, limit: 10, dryRun, reason: 'Bad input batch' }),
			})).json();
		expect(await cancel(true)).toEqual({ matched: 1, cancelled: 0, late: 0, more: false });
		expect(await cancel(false)).toEqual({ matched: 1, cancelled: 1, late: 0, more: false });
		const rerun = await call('/runs/rerun', {
			method: 'POST',
			body: JSON.stringify({
				ref: {
					id: ref.id,
					scope: ref.scope,
					kind: ref.definition.kind,
					definition: ref.definition.id,
					version: ref.definition.version,
				},
				reason: 'Fixed the input',
			}),
		});
		expect(rerun.status).toBe(200);
		expect((await rerun.json()).scope).toBe('acme');
	});
});
