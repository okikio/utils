/**
 * Admin routes for a workflow UI over the PostgreSQL store: read views of scopes, keys, capacity, hosts, queues, claim
 * totals and single runs, and audited controls. `routes()` returns a framework-neutral list; `handler()` serves it as a
 * Web Fetch handler that any host can mount.
 *
 * @example
 * ```ts
 * import { Hono } from 'hono';
 * import * as postgres from '@okikio/storage/workflow/postgres';
 * import * as admin from '@okikio/storage/workflow/postgres/admin';
 *
 * const store = postgres.open({ database, namespace: 'imports' });
 * const inspector = postgres.inspector({ database, namespace: 'imports' });
 * const app = new Hono();
 * // Hono strips `/admin`, so the handler sees `/scopes`, `/runs/cancel` and so on.
 * app.mount('/admin', admin.handler(admin.routes({ inspector, store }), {
 *   authorize: (request, permission) => session(request).can(permission),
 *   actor: (request) => session(request).user,
 * }));
 * ```
 *
 * @module
 */
export { handler, routes } from './routes.ts';
export type { AccessType, AdminOptionsType, PermissionType, RouteType } from './routes.ts';
export * from './schemas.ts';
