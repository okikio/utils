/** Competing writes share the same instruction and history budgets under the run lock. @module */
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { encode, identity } from '@okikio/workflow/execution';
import postgresjs from 'postgres';
import { databaseUrl, sql } from './execution-fixture.ts';
import { Engine } from './scenarios/events.ts';
import { Policy, Program } from './scenarios/execution.ts';

/** Use the public storage entry point, including duplicate delivery after a full budget. */
export function registerCases() {
	it('commits one answer per batch and rejects a later write after the epoch changes', async () => {
		const namespace = crypto.randomUUID();
		const sent: string[] = [];
		const database = postgresjs(databaseUrl, {
			max: 1,
			debug(_connection, query) {
				sent.push(query);
			},
		});
		try {
			await using store = postgres.open({ database, namespace, notifications: false });
			const policy = workflow.PolicySchema.parse({
				...Policy,
				workflows: [{ definition: Program, maxInstructions: 4, requires: ['workflow.steps'] }],
			});
			const definitions = [identity(Program)];
			const host = await store.register('reader', definitions, Engine.id, { activations: 1, activities: 1 }, 60000);
			try {
				await store.jobs(policy).submit(Program, { mode: 'events' }, { scope: 'steps', key: 'batch' });
				const activation = (await store.activate(host, definitions))!;
				await expect(store.readSteps!({ ...activation, claim: { ...activation.claim } })).rejects.toMatchObject({
					code: 'claim_binding',
				});
				expect(await store.readSteps!(activation)).toEqual([]);
				const first = {
					type: 'step' as const,
					path: '0:',
					fingerprint: 'page-0',
					input: encode(0, 64),
					answer: { type: 'success' as const, value: encode('saved', 64) },
				};
				sent.length = 0;
				expect(await store.instruction(activation, first, { park: false })).toEqual(first.answer);
				expect(sent.map((query) => query.split(' ')[0])).toEqual(['select', 'select', 'insert']);
				expect(await store.readSteps!(activation)).toMatchObject([{ path: first.path, outcome: first.answer }]);
				const retry = { ...first, answer: { ...first.answer, value: encode('replacement', 64) } };
				expect(await store.instruction(activation, retry, { park: false })).toEqual(first.answer);

				// Change only the epoch. The lease still matches, so the insert
				// must respect a negative lock result on the reused connection.
				await sql`update utils_workflow.runs set epoch = epoch + 1 where namespace = ${namespace}`;
				await expect(store.readSteps!(activation)).rejects.toMatchObject({ code: 'stale_claim' });
				const next = { ...first, path: '1:', fingerprint: 'page-1' };
				await expect(store.instruction(activation, next, { park: false })).rejects.toMatchObject({
					code: 'stale_claim',
				});
				expect(await sql`select path from utils_workflow.instructions where namespace = ${namespace}`)
					.toHaveLength(1);
			} finally {
				await store.leave(host);
			}
		} finally {
			await database.end();
		}
	});

	it('charges the encoded answer bytes and reuses a saved answer even if a retry is too large', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const value = encode({ title: '東京' }, 1024);
		const resultBytes = new TextEncoder().encode(JSON.stringify(value)).length;
		const policy = workflow.PolicySchema.parse({
			...Policy,
			limits: { ...Policy.limits, resultBytes },
			workflows: [{ definition: Program, maxInstructions: 3, requires: ['workflow.steps'] }],
		});
		const definitions = [identity(Program)];
		const host = await store.register('pages', definitions, Engine.id, { activations: 1, activities: 1 }, 60_000);
		try {
			await store.jobs(policy).submit(Program, { mode: 'events' }, { scope: 'read', key: 'bytes' });
			const activation = (await store.activate(host, definitions))!;
			await store.readSteps!(activation);
			const first = {
				type: 'step' as const,
				path: '0:',
				fingerprint: 'page',
				input: encode(0, 64),
				answer: { type: 'success' as const, value },
			};
			const larger = { type: 'success' as const, value: encode({ title: '東京!' }, 1024) };
			const retry = { ...first, answer: larger };
			const next = { ...retry, path: '1:', fingerprint: 'other' };
			expect(await store.instruction(activation, first, { park: false })).toEqual(first.answer);
			expect(await store.instruction(activation, retry, { park: false })).toEqual(first.answer);
			await expect(store.instruction(activation, next, { park: false })).rejects.toMatchObject({
				code: 'payload_limit',
			});
			expect(await store.readSteps!(activation)).toMatchObject([{ path: first.path, outcome: first.answer }]);
		} finally {
			await store.leave(host);
		}
	});

	it('keeps concurrent paths, parents and answers separate when reusing the insert', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const policy = workflow.PolicySchema.parse({
			...Policy,
			workflows: [{ definition: Program, maxInstructions: 4, requires: ['workflow.steps'] }],
		});
		const definitions = [identity(Program)];
		const host = await store.register('pages', definitions, Engine.id, { activations: 1, activities: 1 }, 60000);
		try {
			await store.jobs(policy).submit(Program, { mode: 'events' }, { scope: 'read', key: 'paths' });
			const activation = (await store.activate(host, definitions))!;
			await store.readSteps!(activation);
			const steps = ['one', 'two'].map((title, index) => ({
				type: 'step' as const,
				path: String(index),
				fingerprint: 'page-' + title,
				parent: index === 0 ? undefined : 'map',
				input: encode(index, 64),
				answer: { type: 'success' as const, value: encode(title, 64) },
			}));
			await Promise.all(steps.map((step) => store.instruction(activation, step, { park: false })));
			const saved = await store.readSteps!(activation);
			expect(saved).toHaveLength(2);
			for (const step of steps) {
				expect(saved.find((row) => row.path === step.path)).toMatchObject({
					parent: step.parent ?? null,
					fingerprint: step.fingerprint,
					outcome: step.answer,
				});
			}
		} finally {
			await store.leave(host);
		}
	});

	for (const limit of ['instruction_limit', 'history_limit']) {
		it('serializes concurrent checkpoints at the ' + limit, async () => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({ database: sql, namespace, notifications: false });
			const policy = workflow.PolicySchema.parse({
				...Policy,
				limits: { ...Policy.limits, historyBytes: limit === 'history_limit' ? 1500 : 65536 },
				claims: { ...Policy.claims, leaseMs: 30000 },
				workflows: [{
					definition: Program,
					maxInstructions: limit === 'instruction_limit' ? 1 : 10,
					requires: ['workflow.steps'],
				}],
			});
			const host = await store.register(
				'budget',
				[identity(Program)],
				Engine.id,
				{ activations: 1, activities: 1 },
				60000,
			);
			try {
				await store.jobs(policy).submit(Program, { mode: 'events' }, { scope: 'steps', key: 'budget' });
				const activation = (await store.activate(host, [identity(Program)]))!;
				expect(await store.readSteps!(activation)).toEqual([]);
				const intents = [0, 1].map((id) => ({
					type: 'step' as const,
					path: String(id) + ':',
					fingerprint: 'page-' + id,
					input: encode(id, 64),
					answer: { type: 'success' as const, value: encode('x'.repeat(900), 1024) },
				}));
				const writes = await Promise.allSettled(
					intents.map((intent) => store.instruction(activation, intent, { park: false })),
				);
				expect(writes.filter((write) => write.status === 'fulfilled')).toHaveLength(1);
				expect(writes.find((write) => write.status === 'rejected')).toMatchObject({ reason: { code: limit } });
				const rows = await store.readSteps!(activation);
				expect(rows).toHaveLength(1);
				const original = intents.find((entry) => entry.path === rows[0]!.path)!;
				// The first committed answer wins, even when a duplicate proposes a new one.
				const retry = { ...original, answer: { type: 'success' as const, value: encode('replacement', 64) } };
				expect(await store.instruction(activation, retry)).toEqual(original.answer);
				await expect(store.instruction(activation, { ...retry, fingerprint: 'changed' })).rejects.toMatchObject({
					code: 'replay_conflict',
				});
				await expect(store.instruction({ ...activation, claim: { ...activation.claim } }, retry)).rejects.toMatchObject(
					{ code: 'claim_binding' },
				);
				// Replay wins even if the caller can no longer supply a valid new answer.
				await expect(store.instruction(activation, { ...original, answer: undefined })).resolves.toEqual(
					original.answer,
				);
				await store.block(activation, 'test');
				await expect(store.instruction(activation, retry)).rejects.toMatchObject({ code: 'stale_claim' });
			} finally {
				await store.leave(host);
			}
		});
	}
}
