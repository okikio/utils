/** Check the transaction across actor and outbox storage and the separate relay's crash boundary. */
import { env } from 'node:process';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { after, before, it } from 'node:test';
import { expect } from '@std/expect';
import postgresjs from 'postgres';
import * as context from '@okikio/context';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as capability from '@okikio/capability/effect';
import * as resources from '@okikio/capability/resource';
import * as workflow from '@okikio/workflow';
import * as workflowPostgres from '@okikio/storage/workflow/postgres';
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';
import * as postgres from '@okikio/storage/actors/postgres';
import * as outbox from '@okikio/storage/outbox/postgres';
import * as delivery from '@okikio/storage/outbox/effect';
import { Note, NotedCounter, prepare, receiver } from './scenarios/actors/effects.ts';
import { Engine, Policy } from './scenarios/events.ts';

const url = env.UTILS_TEST_DATABASE_URL;
if (!url) throw new Error('Actor effects require a disposable PostgreSQL database.');
const database = postgresjs(url, { onnotice() {} });
before(async () => {
	await postgres.migrate({ database });
	await outbox.migrate({ database });
	await workflowPostgres.migrate({ database });
	await prepare(database);
});

it('hands off to one durable workflow when relay acknowledgement is lost after admission', async () => {
	const { actor, namespace, store, box } = fixture();
	const Double = activity.define({
		id: 'actor.note.double',
		version: '1',
		input: schema.number(),
		result: schema.number(),
		placement: engine.require(Engine),
	});
	const Projection = workflow.define({
		id: 'actor.note.projection',
		version: '1',
		input: schema.number(),
		result: schema.number(),
		activities: [Double],
	});
	const policy = workflow.PolicySchema.parse({
		...Policy,
		activities: [{ ...Policy.activities[0]!, definition: Double, requires: [] }],
		workflows: [{ definition: Projection, maxInstructions: 10, requires: [] }],
	});
	await using execution = workflowPostgres.open({ database, namespace });
	const client = workflow.client({ store: execution, policy });
	await using ctx = context.create({ id: 'actor-workflow-relay' });
	const refs: Awaited<ReturnType<typeof client.submit>>[] = [];
	const handler = capability.implement(Note, async (_, occurrence) => {
		refs.push(await client.submit(Projection, occurrence.value, { scope: 'notes', key: occurrence.key }));
		if (refs.length === 1) throw new Error('Fixture lost the relay acknowledgement.');
	});
	await actor.submit({ by: 7 }, { key: 'command' });
	expect((await actors.step(NotedCounter, { scope: namespace, store })).type).toBe('committed');
	expect(await delivery.dispatch(ctx, box, [handler], { delayMs: 0 })).toEqual({ accepted: 0, retried: 1 });
	expect(await delivery.dispatch(ctx, box, [handler])).toEqual({ accepted: 1, retried: 0 });
	expect(refs).toEqual([refs[0], refs[0]]);
	expect(await database`select id from utils_workflow.runs where namespace = ${namespace}`).toHaveLength(1);

	await using owned = resources.create(resources.implementations(), { ctx, host: {} });
	await using worker = await workflow.serve({
		store: execution,
		policies: [policy],
		workflows: [workflow.implement(Projection, function* ({ input }) {
			return yield* activity.request(Double, input);
		})],
		activities: [activity.implement(Double, { run: ({ input }) => Promise.resolve(input * 2) })],
		resources: owned,
		engine: Engine,
		hostId: 'actor-note-projection',
		shutdown: ctx.signal,
		capacity: { activations: 1, activities: 1, finalizers: 1, control: 1 },
	});
	expect(await client.wait(Projection, refs[0]!, { signal: AbortSignal.timeout(10_000) })).toBe(14);
	await worker.drain();
});
after(() => database.end({ timeout: 2 }));

function fixture(maximum?: number) {
	const namespace = crypto.randomUUID();
	const policy = { namespace, ...(maximum === undefined ? {} : { maximum }) };
	const store = postgres.open({ database, outbox: policy });
	return {
		namespace,
		store,
		box: outbox.open({ database, ...policy }),
		actor: actors.open(NotedCounter, { store, scope: namespace, id: 'counter' }),
	};
}

it('rolls back state and all staged effects when the second effect exceeds the outbox bound', async () => {
	const { actor, namespace, store, box } = fixture(1);
	const ticket = await actor.submit({ by: -4 }, { key: 'command' });
	await expect(actors.step(NotedCounter, { scope: namespace, store })).rejects.toMatchObject({ code: 'capacity' });
	expect(await actor.status(ticket)).toEqual({ type: 'pending' });
	expect((await box.list()).entries).toHaveLength(0);
	const [row] = await database`select state, head from utils_actors.actors where scope = ${namespace}`;
	expect(row).toEqual({ state: 0, head: 1 });
});

it('retries the same key and recovers a relay killed after the sink commits', async () => {
	const { actor, namespace, store, box } = fixture();
	const ticket = await actor.submit({ by: 7 }, { key: 'command' });
	expect(await actors.step(NotedCounter, { scope: namespace, store })).toEqual({ type: 'committed', ticket });
	expect(await actor.status(ticket)).toEqual({ type: 'committed', reply: 7 });
	expect(await actor.submit({ by: 7 }, { key: 'command' })).toEqual(ticket);
	const original = (await box.list()).entries[0]!;
	await using ctx = context.create({ id: 'actor-relay-parent' });
	const unavailable = receiver(database, namespace);
	expect(
		await delivery.dispatch(ctx, box, [{
			...unavailable,
			accept: () => Promise.reject(new Error('fixture sink unavailable')),
		}], { delayMs: 0 }),
	).toEqual({ accepted: 0, retried: 1 });
	expect(await box.inspect(Note.id, original.key)).toBe('pending');

	const child = fork(fileURLToPath(new URL('./scenarios/actors/relay.ts', import.meta.url)), [namespace], {
		stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
	});
	const closed = once(child, 'close');
	try {
		const [barrier] = await Promise.race([
			once(child, 'message', { signal: AbortSignal.timeout(10_000) }),
			closed.then(() => {
				throw new Error('Relay exited before sink acceptance.');
			}),
		]);
		expect(barrier).toBe('accepted');
		expect(await box.inspect(Note.id, original.key)).toBe('leased');
	} finally {
		child.kill('SIGKILL');
		const [, signal] = await closed;
		expect(signal).toBe('SIGKILL');
	}
	await database`update utils_outbox.messages set expires = 0 where namespace = ${namespace}`;
	expect(await delivery.dispatch(ctx, box, [receiver(database, namespace)])).toEqual({ accepted: 1, retried: 0 });
	expect(await database`select value from actor_effect_notes where namespace = ${namespace}`).toEqual([{ value: 7 }]);
	expect(await database`select key from actor_effect_inbox where namespace = ${namespace}`).toEqual([{
		key: original.key,
	}]);
	expect(await box.inspect(Note.id, original.key)).toBe('complete');
	expect((await box.list()).entries[0]!.attempt).toBe(3);
	expect(await store.compact({ ticket })).toBe(1);
	expect(await box.prune(Number.MAX_SAFE_INTEGER)).toBe(1);
	expect(await actor.submit({ by: 7 }, { key: 'command' })).toEqual(ticket);
	expect(await actor.status(ticket)).toEqual({ type: 'expired' });
	expect(await actors.step(NotedCounter, { scope: namespace, store })).toEqual({ type: 'idle' });
	expect((await box.list()).entries).toHaveLength(0);
});
