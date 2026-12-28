/**
 * Admin routes for a workflow UI over the PostgreSQL store: read views of scopes, keys, capacity, hosts, queues, claim
 * totals and single runs, and audited controls. `routes()` returns a framework-neutral list; `handler()` serves it as a
 * Web Fetch handler that any host can mount.
 *
 * Pass `[...Object.values(controls), ...Object.values(reads)]` to `endpoint.openapi` to document the control and claim explanation request and success bodies.
 * Both the Fetch handler and the endpoint declarations use the same readers. The host validates the caller's permission,
 * supplies the actor for the audit, and binds the workflow namespace. A request cannot select either identity.
 * A 409 response means the operator should read the latest run state before retrying.
 *
 * @example
 * ```ts
 * import { Hono } from 'hono';
 * import { mount as mountHandler } from 'hono/mount';
 * import * as postgres from '@okikio/storage/workflow/postgres';
 * import * as admin from '@okikio/storage/workflow/postgres/admin';
 *
 * // Supply the application's PostgreSQL pool and authenticated session lookup.
 * export function mount(
 *   database: import('postgres').Sql,
 *   session: (request: Request) => { user: string; can(permission: admin.PermissionType): boolean },
 * ) {
 *   const store = postgres.open({ database, namespace: 'imports' });
 *   const inspector = postgres.inspector({ database, namespace: 'imports' });
 *   const app = new Hono();
 *   // Hono strips `/admin`, so the handler sees `/scopes`, `/runs/cancel` and so on.
 *   app.all('/admin/*', mountHandler(admin.handler(admin.routes({ inspector, store }), {
 *     authorize: (request, permission) => session(request).can(permission),
 *     actor: (request) => session(request).user,
 *   })));
 *   return app;
 * }
 * ```
 *
 * @module
 */
export { handler, routes } from './routes.ts';
export type { AccessType, AdminOptionsType, PermissionType, RouteType } from './routes.ts';
export * from './schemas.ts';
export { controls } from './endpoints.ts';
export { reads } from './read-endpoints.ts';
