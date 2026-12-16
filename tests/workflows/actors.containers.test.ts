/** Prove actor recovery across two pinned Node containers and a pinned PostgreSQL instance. @module */
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { it } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { AsyncDisposableStack } from '@okikio/dispose';
import * as postgres from '@okikio/storage/actors/postgres';
import * as actors from '@okikio/workflow/actors';
import { expect } from '@std/expect';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import postgresjs from 'postgres';
import { GenericContainer, getContainerRuntimeClient, Network, Wait } from 'testcontainers';
import { build } from 'tsdown';
import * as images from '../fixtures/images.ts';
import { AlarmCounter } from './scenarios/actors/counter.ts';
import { evidence, until } from './fixtures/evidence.ts';

it(
	'replaces a killed actor worker over a delayed database link under hot-actor load',
	{ timeout: 120_000 },
	async () => {
		await using owners = new AsyncDisposableStack();
		const root = new URL('../../', import.meta.url);
		const temporary = new URL('.tmp/', root);
		await mkdir(temporary, { recursive: true });
		const output = await mkdtemp(fileURLToPath(new URL('actors-containers-', temporary)));
		owners.defer(() => rm(output, { recursive: true, force: true }));
		const { bundles } = await build({
			config: false,
			cwd: fileURLToPath(root),
			entry: { worker: 'tests/workflows/scenarios/actors/container.ts' },
			outDir: output,
			platform: 'node',
			target: 'node26',
			format: ['esm'],
			dts: false,
			deps: { alwaysBundle: [/.*/] },
			inputOptions: { resolve: { mainFields: ['module', 'main'] } },
			publint: false,
			attw: false,
		});
		let worker: string | undefined;
		for (const bundle of bundles) {
			for (const chunk of bundle.chunks) {
				if (chunk.type === 'chunk' && chunk.isEntry && chunk.name === 'worker') worker = chunk.fileName;
			}
			await bundle[Symbol.asyncDispose]();
		}
		if (!worker) throw new Error('The actor worker did not produce a runnable entry.');

		const network = await new Network().start();
		owners.defer(async () => void await network.stop());
		const sql = await new PostgreSqlContainer(images.Postgres).withNetwork(network).withNetworkAliases('database')
			.withDatabase('actors').withUsername('fixture').withPassword('fixture').start();
		owners.defer(async () => void await sql.stop());
		const database = postgresjs(sql.getConnectionUri(), { onnotice() {} });
		owners.defer(() => database.end({ timeout: 2 }));
		await database.unsafe(await readFile(new URL('./scenarios/actors/revision1.sql', import.meta.url), 'utf8'));
		await Promise.all([postgres.migrate({ database }), postgres.migrate({ database })]);
		const store = postgres.open({ database });
		const address = { scope: 'upgrade', kind: AlarmCounter.kind, id: 'counter' };
		const legacy = actors.open(AlarmCounter, { ...address, store });
		const prior = { address, version: AlarmCounter.version, key: 'first', sequence: 1 };
		const pending = { ...prior, key: 'second', sequence: 2 };
		expect(await legacy.status(prior)).toEqual({ type: 'committed', reply: 3 });
		expect(await actors.step(AlarmCounter, { scope: address.scope, store })).toEqual({
			type: 'committed',
			ticket: pending,
		});
		expect(await legacy.status(pending)).toEqual({ type: 'committed', reply: 7 });

		const scope = crypto.randomUUID();
		const report = await evidence('actor-worker-replacement');
		const actor = actors.open(AlarmCounter, { store, scope, id: 'counter' });
		const cold = actors.open(AlarmCounter, { store, scope, id: 'independent' });
		const commands = 56;
		const oneWayDelayMs = 10;
		const seed = await actor.submit({ by: 5, at: 0 }, { key: 'seed' });
		expect(await actors.step(AlarmCounter, { scope, store })).toEqual({ type: 'committed', ticket: seed });

		const start = async (role: 'initial' | 'replacement', barrier: string) => {
			let diagnostic = '';
			const container = await new GenericContainer(images.Node).withNetwork(network).withWorkingDir('/app')
				.withCopyDirectoriesToContainer([{ source: output, target: '/app' }])
				.withEnvironment({
					DATABASE_URL: 'postgres://fixture:fixture@database:5432/actors',
					ACTOR_SCOPE: scope,
					ACTOR_WORKER: role,
					ACTOR_TURNS: String(commands + 2),
					ACTOR_LINK_DELAY_MS: String(role === 'replacement' ? oneWayDelayMs : 0),
				})
				.withCommand(['node', worker])
				.withLogConsumer((stream) => stream.on('data', (chunk) => diagnostic = (diagnostic + chunk).slice(-8192)))
				.withWaitStrategy(Wait.forLogMessage(barrier)).withStartupTimeout(75_000).start()
				.catch((cause: unknown) => {
					throw new Error(`Actor container ${role} did not reach ${barrier}. ${diagnostic}`, { cause });
				});
			owners.defer(async () => void await container.stop({ timeout: 0 }));
			return container;
		};

		const initial = await start('initial', 'actor head held');
		const first = { ...seed, key: 'alarm:1', sequence: 2 };
		const queued: { ticket: actors.Ticket; by: number; acceptedMs: number }[] = [];
		const admit = async (index: number) => {
			const by = index % 7 + 1;
			queued.push({ ticket: await actor.submit({ by }, { key: String(index) }), by, acceptedMs: performance.now() });
		};
		for (let index = 0; index < 24; index++) await admit(index);
		expect(await actor.status(first)).toEqual({ type: 'pending' });
		const independent = await cold.submit({ by: 13 }, { key: 'warm-path' });
		const runtime = await getContainerRuntimeClient();
		await runtime.container.getById(initial.getId()).kill({ signal: 'SIGKILL' });
		const killed = performance.now();
		const observed = await Promise.allSettled(
			[
				start('replacement', 'actor heads committed'),
				(async () => {
					for (let index = 24; index < commands; index++) {
						await admit(index);
						await pause(275);
					}
				})(),
				(async () => {
					await until(async () => (await cold.status(independent)).type === 'committed', 'independent actor commits');
					const independentMs = performance.now() - killed;
					expect(await actor.status(first)).toEqual({ type: 'pending' });
					await until(async () => (await actor.status(first)).type === 'committed', 'hot alarm commits');
					return { independentMs, hotRecoveryMs: performance.now() - killed };
				})(),
			] as const,
		);
		const [replacementResult, producer, timing] = observed;
		for (const result of observed) if (result.status === 'rejected') throw result.reason;
		if (replacementResult.status !== 'fulfilled' || producer.status !== 'fulfilled' || timing.status !== 'fulfilled') {
			throw new Error('Expected all recovery observations.');
		}
		const replacement = replacementResult.value;
		expect(replacement.getId()).not.toBe(initial.getId());
		expect(await cold.status(independent)).toEqual({ type: 'committed', reply: 13 });
		expect(await actor.status(first)).toEqual({ type: 'committed', reply: 1005 });
		let total = 1005;
		for (const [position, { ticket, by }] of queued.sort((a, b) => a.ticket.sequence - b.ticket.sequence).entries()) {
			expect(ticket.sequence).toBe(position + 3);
			total += by;
			expect(await actor.status(ticket)).toEqual({ type: 'committed', reply: total });
		}
		expect(queued).toHaveLength(commands);
		const [row] =
			await database`select generation, state from utils_actors.actors where scope = ${scope} and id = 'counter'`;
		expect(Number(row?.generation)).toBe(commands + 3);
		expect(row?.state).toBe(total);
		await report.save('result.json', {
			workerImage: images.Node,
			databaseImage: images.Postgres,
			oneWayDelayMs,
			commands,
			...timing.value,
			drainAndVerifyMs: performance.now() - killed,
			total,
			admittedAfterKill: queued.filter((entry) => entry.acceptedMs >= killed).length,
		});
	},
);
