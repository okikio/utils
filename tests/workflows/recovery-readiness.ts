import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as workflow from '@okikio/workflow';
import * as context from '@okikio/context';
import * as resource from '@okikio/capability/resource';
import * as postgres from '@okikio/storage/workflow/postgres';
import { fingerprint } from '@okikio/workflow/execution';
import { ImportEngine, ImportPolicy, Parse, Resolution, ResolutionLive, Resolve } from './scenarios/import.ts';
import { Acquire, Expire, ResearchPolicy } from './scenarios/research.ts';
import { Child, host, research, source, sql, until } from './recovery-fixture.ts';

/** Register the recovery readiness cases in the parent suite. */
export function registerCases() {
	it('missing raw bytes fail extraction without recapturing expired evidence', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ResearchPolicy });
		const execution = host(namespace, 'research.extract.before-read');
		try {
			await execution.ready();
			const { input, ref } = await research(client);
			await execution.event('research.extract.before-read');
			await sql`update captures set body=null where scope=${input.scope}`;
			execution.child.kill('SIGUSR1');
			await expect(client.wait(Acquire, ref, { signal: AbortSignal.timeout(15_000) })).rejects.toMatchObject({
				code: 'failed',
			});
			const captures = await sql`select * from captures where scope=${input.scope}`;
			expect(captures).toHaveLength(1);
			expect(captures[0]!.body).toBeNull();
			expect(await sql`select * from contributions where scope=${input.scope}`).toHaveLength(0);
		} finally {
			await execution.close();
		}
	});

	it('readiness stays false during assembly while liveness answers', async () => {
		const execution = host(crypto.randomUUID(), 'host.before-serve');
		try {
			const event = await execution.event('listening');
			await execution.event('host.before-serve');
			const origin = `http://127.0.0.1:${event.port}`;
			for (const [path, expected] of [['ready', 503], ['live', 200]] as const) {
				const response = await fetch(`${origin}/${path}`);
				await response.body?.cancel();
				expect(response.status).toBe(expected);
			}
			execution.child.kill('SIGUSR1');
			await execution.ready();
		} finally {
			await execution.close();
		}
	});

	it('a drain deadline reports active cleanup truthfully until hard process death', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const first = host(namespace, 'import.cleanup', 'node', { DRAIN_MS: '100' });
		let replacement: Child | undefined;
		try {
			const origin = await first.ready();
			const { ref } = await source(client);
			await first.event('import.cleanup');
			// Parsing accepts a resolution workflow before it enters cleanup. Let that independent
			// work finish so the active slot below can only belong to the suspended cleanup.
			await until(async () => {
				const [resolution] = await sql`select state from utils_workflow.runs
					where namespace = ${namespace} and definition = ${Resolution.id}`;
				return resolution?.state === 'completed';
			});
			first.child.kill('SIGTERM');
			const event = await first.event('drain');
			expect(event.code).toBe('drain_timeout');
			expect(event.state).toMatchObject({ phase: 'draining', active: 1 });
			const response = await fetch(`${origin}/ready`);
			await response.body?.cancel();
			expect(response.status).toBe(503);
			expect(first.child.exitCode).toBeNull();
			await first.kill();
			replacement = host(namespace);
			await replacement.ready();
			await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
		} finally {
			await first.close();
			await replacement?.close();
		}
	});

	it('split workers still reject a wrong engine, missing local resources, and a different local definition', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		await using ctx = context.create({ id: 'local-bindings' });
		await using resources = resource.create(resource.implementations(), { ctx, host: {} });
		const options: workflow.ServeOptions = {
			store,
			policies: [ImportPolicy],
			engine: ImportEngine,
			workflows: [],
			activities: [{ definition: Resolve, async invoke() {} }],
			resources,
			capacity: { activations: 1, activities: 1, control: 1, finalizers: 1 },
			hostId: 'invalid-local',
			shutdown: new AbortController().signal,
		};
		await expect(workflow.serve({ ...options, engine: { ...ImportEngine, id: 'wrong' } }))
			.rejects.toMatchObject({ code: 'engine_binding' });
		await expect(workflow.serve(options)).rejects.toMatchObject({ code: 'resource_binding' });
		await expect(workflow.serve({
			...options,
			workflows: [ResolutionLive],
			activities: [{ definition: { ...Resolve, resources: [] }, async invoke() {} }],
		})).rejects.toMatchObject({ code: 'activity_binding' });
		expect(await sql`select id from utils_workflow.hosts where namespace=${store.namespace}`).toHaveLength(0);
	});

	it('a worker rejects conflicting retry rules before registering', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		await using ctx = context.create({ id: 'compatibility' });
		await using resources = resource.create(resource.implementations(), { ctx, host: {} });
		const definition = {
			...Parse,
			resources: [],
			resilience: [{ kind: 'resilience' as const, type: 'timeout' as const, duration: Temporal.Duration.from('PT1S') }],
		};
		const policy = workflow.PolicySchema.parse({
			...ImportPolicy,
			activities: [ImportPolicy.activities.find((entry) => entry.definition.id === Parse.id)!],
			workflows: [],
			successors: [],
			finalizers: [],
		});
		await expect(
			workflow.serve({
				store,
				policies: [policy],
				engine: ImportEngine,
				workflows: [],
				activities: [{ definition, async invoke() {} }],
				resources,
				capacity: { activations: 1, activities: 1, control: 1, finalizers: 1 },
				hostId: 'incompatible',
				shutdown: new AbortController().signal,
			}),
		).rejects.toMatchObject({ code: 'resilience_binding' });
		expect(await sql`select * from utils_workflow.hosts where namespace=${store.namespace}`).toHaveLength(0);
	});

	it('keeps an import pending until a worker accepts its saved policy', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const policy = workflow.PolicySchema.parse({ ...ImportPolicy, version: 'unregistered' });
		const client = workflow.client({ store, policy });
		const { input, ref } = await source(client);
		const execution = host(namespace);
		try {
			await execution.ready();
			// Prove the first worker has processed a later request, without relying on a sleep.
			const current = workflow.client({ store, policy: ImportPolicy });
			const offered = await source(current);
			await current.wait(Parse, offered.ref, { signal: AbortSignal.timeout(15_000) });
			expect((await client.get(Parse, ref)).state).toBe('waiting');
			expect(await sql`select * from source_rows where scope=${input.scope}`).toHaveLength(0);
		} finally {
			await execution.close();
		}
		const replacement = host(namespace, '', 'node', { CORE_POLICY: JSON.stringify(policy) });
		try {
			await replacement.ready();
			await client.wait(Parse, ref, { signal: AbortSignal.timeout(15_000) });
			expect(await sql`select * from source_rows where scope=${input.scope}`).toHaveLength(2);
		} finally {
			await replacement.close();
		}
	});

	it('a deferred raw deletion receipt survives process loss and reconstructs its next timer', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ResearchPolicy });
		const first = host(namespace, 'research.expiry.committed');
		let replacement: Child | undefined;
		try {
			await first.ready();
			const { input, ref } = await research(client, 20_000);
			await client.wait(Acquire, ref, { signal: AbortSignal.timeout(15_000) });
			// The writer holds the owner lock before expiry. Commit its last write only after the
			// deletion job is claimed. A slow worker can otherwise miss the two-second retention window.
			await sql.begin(async (transaction) => {
				await transaction`select id from research where scope = ${input.scope} for update`;
				await until(async () => {
					const [claim] = await transaction`select j.id from utils_workflow.jobs j
						join utils_workflow.runs r on r.namespace = j.namespace and r.id = j.run
						where j.namespace = ${namespace} and r.definition = ${Expire.id} and j.state = 'claimed'`;
					return claim !== undefined;
				}, 30_000);
				await transaction`update research set latest_at=clock_timestamp() where scope=${input.scope}`;
			});
			const event = await first.event('research.expiry.committed');
			expect(event.deleted).toBe(0);
			expect((await sql`select body from captures where scope=${input.scope}`)[0]!.body).not.toBeNull();
			await first.kill();
			replacement = host(namespace);
			await replacement.ready();
			await until(async () => (await sql`select closed from research where scope=${input.scope}`)[0]!.closed);
			expect((await sql`select body from captures where scope=${input.scope}`)[0]!.body).toBeNull();
			expect(await sql`select * from utils_workflow.instructions where namespace=${namespace} and type='sleep-until'`)
				.toHaveLength(2);
			expect(await sql`select * from contributions where scope=${input.scope} and commit is not null`).toHaveLength(1);
		} finally {
			await first.close();
			await replacement?.close();
		}
	});

	it('reserved finalizer capacity progresses while both ordinary activity slots are held in cleanup', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: ImportPolicy });
		const execution = host(namespace, 'import.cleanup', 'node', { PAUSE_ALL: '1' });
		try {
			await execution.ready();
			const first = await source(client);
			const second = await source(client);
			await until(async () => execution.events.filter((entry) => entry.name === 'import.cleanup').length === 2);
			const third = await source(client);
			await client.cancel(third.ref, 'withdraw pending import');
			await until(async () => (await client.get(Parse, third.ref)).state === 'cancelled');
			expect(await sql`select * from exits where run=${third.ref.id}`).toHaveLength(1);
			expect((await client.get(Parse, first.ref)).state).toBe('waiting');
			expect((await client.get(Parse, second.ref)).state).toBe('waiting');
			execution.child.kill('SIGUSR1');
			await client.wait(Parse, first.ref, { signal: AbortSignal.timeout(15_000) });
			await client.wait(Parse, second.ref, { signal: AbortSignal.timeout(15_000) });
		} finally {
			execution.child.kill('SIGUSR1');
			await execution.close();
		}
	});

	it('readiness requires a successful recovery scan after database access returns', async () => {
		const execution = host(crypto.randomUUID());
		try {
			const origin = await execution.ready();
			await sql`alter schema utils_workflow rename to utils_workflow_outage`;
			await until(async () => {
				const response = await fetch(`${origin}/ready`);
				const snapshot = await response.json();
				return response.status === 503 && snapshot.host.reasons.includes('loop_fault');
			});
			await sql`alter schema utils_workflow_outage rename to utils_workflow`;
			await execution.ready();
		} finally {
			const missing = await sql`select 1 from pg_namespace where nspname='utils_workflow_outage'`;
			if (missing.length) await sql`alter schema utils_workflow_outage rename to utils_workflow`;
			await execution.close();
		}
	});

	it('readiness ends at its deadline while a registration renewal is still blocked on a database lock', async () => {
		const namespace = crypto.randomUUID();
		const execution = host(namespace, '', 'node', { LOCK_MS: '3000' });
		try {
			const origin = await execution.ready();
			await sql.begin(async (transaction) => {
				await transaction`select id from utils_workflow.hosts where namespace=${namespace} for update`;
				const response = await fetch(`${origin}/ready`, { signal: AbortSignal.timeout(1800) });
				const snapshot = await response.json();
				expect(response.status).toBe(503);
				expect(snapshot.host.reasons).toContain('authority_unavailable');
				expect(
					await transaction`select pid from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like '%"utils_workflow"."hosts"%'`,
				).not.toHaveLength(0);
			});
			await execution.ready();
		} finally {
			await execution.close();
		}
	});

	it('rejects an incomplete current schema without silently repairing it during migration', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		await sql`alter table utils_workflow.runs drop column trace`;
		try {
			await expect(store.check()).rejects.toMatchObject({ code: 'schema_version' });
			await postgres.migrate({ database: sql });
			await expect(store.check()).rejects.toMatchObject({ code: 'schema_version' });
		} finally {
			// Current-version migrate deliberately performs no DDL. The test owns
			// this artificial corruption and must repair it before other checks.
			await sql`alter table utils_workflow.runs add column trace jsonb`;
		}
		await store.check();
	});

	it('encoding normalizes object order and negative zero and rejects live or cyclic values', async () => {
		expect(await fingerprint({ b: 1, a: -0 })).toBe(await fingerprint({ a: 0, b: 1 }));
		await expect(fingerprint(new Date())).rejects.toThrow();
		await expect(fingerprint({
			get value() {
				throw new Error('must not read');
			},
		})).rejects.toThrow();
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		await expect(fingerprint(cyclic)).rejects.toThrow();
	});
}
