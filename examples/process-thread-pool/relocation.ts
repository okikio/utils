/** Move one unfinished order between two physical PostgreSQL servers with a partitioned client route. */
import '@okikio/dispose/polyfill';
import '@okikio/duration/polyfill';
import process from 'node:process';
import { deepStrictEqual, equal, notEqual, ok, rejects } from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import postgresjs from 'postgres';
import * as storage from '@okikio/storage/workflow/postgres';
import * as actorStorage from '@okikio/storage/actors/postgres';
import * as actors from '@okikio/workflow/actors';
import * as workflow from '@okikio/workflow';
import { launch } from './launch.ts';
import { Packing, Policy, Stock } from './order.ts';
import { route } from './partition.ts';
import { ipfs } from './artifacts.ts';

/** Capture a small warm round-trip control on the same route used by the first worker. */
async function samples(database: ReturnType<typeof postgresjs>) {
	await database`select 1`;
	const elapsed: number[] = [];
	for (let index = 0; index < 20; index++) {
		const start = performance.now();
		await database`select 1`;
		elapsed.push(performance.now() - start);
	}
	elapsed.sort((left, right) => left - right);
	return { count: elapsed.length, p50Ms: elapsed[9], p95Ms: elapsed[18] };
}

/** The outer test owns database promotion. This fixture owns worker processes and their client routes. */
export async function stageOrder(
	owner: AsyncDisposableStack,
	primaryUrl: string,
	primary: ReturnType<typeof postgresjs>,
	standby: ReturnType<typeof postgresjs>,
	artifactEndpoint?: string,
	linkDelayMs = 12,
	planned = false,
) {
	await actorStorage.migrate({ database: primary });
	const namespace = `region-packing-${crypto.randomUUID()}`;
	if (!Number.isSafeInteger(linkDelayMs) || linkDelayMs < 0 || linkDelayMs > 100) {
		throw new RangeError('Route delay must be an integer from 0 to 100 ms per direction.');
	}
	const firstRoute = owner.use(await route(new URL(primaryUrl), linkDelayMs));
	const stale = postgresjs(firstRoute.url, { onnotice() {}, max: 1, connect_timeout: 2 });
	owner.defer(() => stale.end({ timeout: 2 }));
	const before = await samples(primary);
	const across = await samples(stale);
	const first = owner.use(storage.open({ database: primary, namespace, notifications: false }));
	const client = workflow.client({ store: first, policy: Policy });
	const roles = [
		owner.use(launch(firstRoute.url, namespace, 'orchestrator')),
		owner.use(launch(firstRoute.url, namespace, 'actor')),
		owner.use(launch(firstRoute.url, namespace, 'worker', 'pool', 'reservation-read', '2')),
	] as const;
	await Promise.all(roles.map((role) => role.event('ready')));
	const captured = { revision: 'primary-price-v1', observedAt: '2026-12-20T23:59:59.000Z', itemsPerBox: 2 };
	const artifactStarted = performance.now();
	const artifact = artifactEndpoint === undefined ? undefined : await ipfs(new URL(artifactEndpoint)).put(
		new TextEncoder().encode(JSON.stringify(captured)),
		AbortSignal.timeout(5000),
	);
	const artifactWriteMs = artifact === undefined ? undefined : performance.now() - artifactStarted;
	const quote = artifact === undefined ? captured : { ...captured, artifact };
	const request = { id: 'regional-order', quantity: 3, quote };
	const admission = performance.now();
	const ref = await client.submit(Packing, request, { scope: namespace, key: request.id });
	const acceptedMs = performance.now() - admission;
	const cyclesBeforeRecovery = firstRoute.queryCycles();
	equal((await roles[2].event('reservation-read')).sequence, 1);
	const reservedMs = performance.now() - admission;
	const saved = await primary`select key,status,reply from utils_actors.messages where scope=${namespace}`;
	deepStrictEqual([...saved], [{ key: 'regional-order:reserve', status: 'committed', reply: 7 }]);
	await rejects(standby`update utils_actors.actors set state='99' where scope=${namespace}`, { code: '25006' });
	const fault = performance.now();
	const staleActor = actors.open(Stock, {
		scope: namespace,
		id: 'sku-9',
		store: actorStorage.open({ database: stale }),
	});
	let silentMs: number | undefined;
	if (planned) firstRoute.retire();
	else {
		firstRoute.partition();
		const delayed = staleActor.submit(1, { key: 'stale-route' }).then(() => 'accepted', () => 'failed');
		equal(await Promise.race([delayed, pause(100, 'silent')]), 'silent');
		equal((await primary`select 1 as ready`)[0]?.ready, 1);
		silentMs = performance.now() - fault;
		// The primary can still write. The parent test must stop it before promotion.
		firstRoute.retire();
		equal(await delayed, 'failed');
	}
	const retiredMs = performance.now() - fault;
	await Promise.all(roles.map((role) => role.kill()));
	return {
		async resume(promotedUrl: string) {
			const writerReadyMs = performance.now() - fault;
			await rejects(staleActor.submit(1, { key: 'stale-route' }));
			const staleRejectedMs = performance.now() - fault;
			const second = owner.use(storage.open({ database: standby, namespace, notifications: false }));
			const recovered = workflow.client({ store: second, policy: Policy });
			const changed = {
				...request,
				quote: { revision: 'replacement-price-v2', observedAt: '2026-12-21T00:00:00.000Z', itemsPerBox: 1 },
			};
			await rejects(recovered.submit(Packing, changed, { scope: namespace, key: request.id }), {
				code: 'admission_conflict',
			});
			equal((await recovered.submit(Packing, request, { scope: namespace, key: request.id })).id, ref.id);
			const replacementRoute = owner.use(await route(new URL(promotedUrl), linkDelayMs));
			const replacement = [
				owner.use(launch(replacementRoute.url, namespace, 'orchestrator')),
				owner.use(launch(replacementRoute.url, namespace, 'actor')),
				owner.use(launch(replacementRoute.url, namespace, 'worker', 'pool', '', '1', artifactEndpoint)),
			] as const;
			await Promise.all(replacement.map((role) => role.event('ready')));
			const replacementReadyMs = performance.now() - fault;
			equal((await replacement[2].event('reservation-read')).sequence, 1);
			const reservationRecoveredMs = performance.now() - fault;
			const packing = await replacement[2].event('packing-computed');
			const warm = await replacement[2].event('packing-warm');
			equal(packing.pid, warm.pid);
			equal(packing.thread, warm.thread);
			const packingComputedMs = performance.now() - fault;
			deepStrictEqual(packing.quote, quote);
			if (artifact !== undefined) ok(packing.artifactReadMs !== undefined);
			notEqual(packing.observedAt, captured.observedAt);
			equal(packing.workerItemsPerBox, '1');
			ok(packing.thread && packing.thread > 0);
			const result = await recovered.wait(Packing, ref, { signal: AbortSignal.timeout(18_000) });
			const completedMs = performance.now() - fault;
			const cycles = {
				sourceAfterAdmission: firstRoute.queryCycles() - cyclesBeforeRecovery,
				replacementThroughCompletion: replacementRoute.queryCycles(),
			};
			deepStrictEqual({ ...result }, { remaining: 7, boxes: 2 });
			const reservations = await standby`select key,status,reply from utils_actors.messages where scope=${namespace}`;
			deepStrictEqual([...reservations], [...saved]);
			const inventory = await standby`select state from utils_actors.actors where scope=${namespace}`;
			deepStrictEqual([...inventory], [{ state: 7 }]);
			await Promise.all(replacement.map((role) => role.kill()));
			return {
				ref,
				result,
				reservations: reservations.length,
				captured,
				workerItemsPerBox: packing.workerItemsPerBox,
				artifactWriteMs,
				artifactReadMs: packing.artifactReadMs,
				acceptedMs,
				reservedMs,
				silentMs,
				retiredMs,
				writerReadyMs,
				staleRejectedMs,
				replacementReadyMs,
				reservationRecoveredMs,
				packingComputedMs,
				completedMs,
				linkDelayMs,
				planned,
				cycles,
				before,
				across,
			};
		},
	};
}

if (import.meta.main) {
	const primaryUrl = process.env.PACKING_PRIMARY_URL;
	const standbyUrl = process.env.PACKING_STANDBY_URL;
	if (!process.send || !primaryUrl || !standbyUrl) {
		throw new Error('The relocation fixture needs two disposable database routes and an attached controller.');
	}
	await using owner = new AsyncDisposableStack();
	const primary = postgresjs(primaryUrl, { max: 2, connect_timeout: 2, onnotice() {} });
	const standby = postgresjs(standbyUrl, { max: 2, connect_timeout: 2, onnotice() {} });
	owner.defer(() => primary.end({ timeout: 2 }));
	owner.defer(() => standby.end({ timeout: 2 }));
	const promoted = Promise.withResolvers<void>();
	process.once('message', (message) => {
		if (message === 'promoted') promoted.resolve();
		else promoted.reject(new Error('Expected a promotion acknowledgement.'));
	});
	process.once('disconnect', () => promoted.reject(new Error('Packing drill controller disconnected.')));
	const order = await stageOrder(
		owner,
		primaryUrl,
		primary,
		standby,
		process.env.PACKING_IPFS_RPC,
		Number(process.env.PACKING_ROUTE_DELAY_MS ?? 12),
		process.env.PACKING_PLANNED_CUTOVER === '1',
	);
	process.send({ type: 'partitioned' });
	await promoted.promise;
	process.send({ type: 'completed', result: await order.resume(standbyUrl) });
	process.disconnect?.();
}
