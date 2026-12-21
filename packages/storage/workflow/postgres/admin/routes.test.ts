import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as endpoint from '@okikio/server/endpoint';
import { ExecutionError } from '@okikio/workflow/execution';
import { controls, explain, handler, reads, routes } from './mod.ts';
import type { AdminOptionsType } from './mod.ts';

const run = { id: 'run-a', scope: 'imports', kind: 'workflow', definition: 'copy', version: '1' };
const body = { ref: run, revision: 8, reason: 'Inspect a stuck import.' };

describe('operator run controls', () => {
	it('projects wire fields and success responses from the route declarations', async () => {
		const document = await endpoint.openapi([...Object.values(controls), ...Object.values(reads), explain], {
			title: 'Workflow admin',
			version: '1',
		});
		expect(Object.keys(document.paths)).toEqual([
			'/runs/pause',
			'/runs/resume',
			'/runs/cancel',
			'/scopes/configure',
			'/constraints/configure',
			'/hosts/drain',
			'/runs/rerun',
			'/runs/promote',
			'/scopes',
			'/constraints',
			'/capacity',
			'/hosts',
			'/queue',
			'/dispatches',
			'/runs/inspect',
			'/runs/explain',
		]);
		expect(document.paths['/runs/pause']?.post).toMatchObject({
			requestBody: { content: { 'application/json': { schema: { required: ['ref', 'reason'] } } } },
			responses: { 200: { content: { 'application/json': { schema: { required: ['paused', 'revision'] } } } } },
		});
	});

	it('uses the registered actor and namespace and rejects injected fields', async () => {
		const calls: unknown[] = [];
		const fetch = handler(
			routes({
				inspector: {} as AdminOptionsType['inspector'],
				store: {
					namespace: 'owned',
					async pause(
						ref: Parameters<AdminOptionsType['store']['pause']>[0],
						by: Parameters<AdminOptionsType['store']['pause']>[1],
					) {
						calls.push({ ref, by });
						return { paused: true, revision: 9 };
					},
				} as unknown as AdminOptionsType['store'],
			}),
			{ authorize: () => true, actor: () => 'operator' },
		);
		const send = (value: unknown) =>
			fetch(new Request('http://test.invalid/runs/pause', { method: 'POST', body: JSON.stringify(value) }));
		expect((await send({ ...body, actor: 'spoof' })).status).toBe(400);
		expect((await send({ ...body, ref: { ...run, namespace: 'spoof' } })).status).toBe(400);
		const reply = await send(body);
		expect(reply.status).toBe(200);
		expect(await reply.json()).toEqual({ paused: true, revision: 9 });
		expect(calls).toEqual([{
			ref: {
				id: 'run-a',
				namespace: 'owned',
				scope: 'imports',
				definition: { kind: 'workflow', id: 'copy', version: '1' },
			},
			by: { actor: 'operator', reason: body.reason, revision: 8 },
		}]);
	});

	it('returns declared permission and revision errors without accepting a write', async () => {
		const list = routes({
			inspector: {} as AdminOptionsType['inspector'],
			store: {
				namespace: 'owned',
				async pause() {
					throw new ExecutionError('control_conflict');
				},
			} as unknown as AdminOptionsType['store'],
		});
		const request = () => new Request('http://test.invalid/runs/pause', { method: 'POST', body: JSON.stringify(body) });
		const blocked = handler(list, {
			authorize: () => false,
			actor: () => {
				throw new Error('Must not identify a denied caller.');
			},
		});
		expect((await blocked(request())).status).toBe(403);
		const allowed = handler(list, { authorize: () => true, actor: () => 'operator' });
		const conflict = await allowed(request());
		expect(conflict.status).toBe(409);
		expect(await conflict.json()).toMatchObject({ error: 'control_conflict' });
	});

	it('rejects repeated query fields before invoking the inspector', async () => {
		const fetch = handler(
			routes({
				inspector: {} as AdminOptionsType['inspector'],
				store: { namespace: 'owned' } as unknown as AdminOptionsType['store'],
			}),
			{ authorize: () => true, actor: () => '' },
		);
		expect((await fetch(new Request('http://test.invalid/scopes?limit=1&limit=2'))).status).toBe(400);
	});
});
