/** Shared behavioral checks for real actor stores. @module */
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';
import type { Address, Status, Ticket } from '@okikio/workflow/actors/store';
import * as fc from 'fast-check';
import type { ActorStore } from '@okikio/storage/actors/sqlite';

const Counter = actors.define({
	kind: 'contract-counter',
	version: '1',
	state: schema.number(),
	message: schema.object({ amount: schema.number(), schedule: schema.optional(schema.boolean()) }),
	reply: schema.number(),
	initial: 0,
	receive(total, { amount, schedule }) {
		const state = total + amount;
		return { state, reply: state, ...(schedule ? { schedule: { at: 0, message: { amount: 10 } } } : {}) };
	},
});

/** Compare observed tickets and receipts with a separate queue for each actor ID. */
export async function checkQueue(store: ActorStore): Promise<void> {
	const operations = fc.array(
		fc.oneof(
			fc.record({
				type: fc.constant('submit' as const),
				id: fc.constantFrom('left', 'right'),
				key: fc.integer({ min: 0, max: 8 }),
				amount: fc.integer({ min: -5, max: 5 }),
			}),
			fc.record({ type: fc.constant('step' as const) }),
		),
		{ minLength: 1, maxLength: 35 },
	);
	await fc.assert(
		fc.asyncProperty(operations, async (steps) => {
			const scope = crypto.randomUUID();
			const ids = ['left', 'right'] as const;
			const refs = new Map(ids.map((id) => [id, actors.open(Counter, { store, scope, id })]));
			const queues = new Map(ids.map((id) => [id, {
				next: 1,
				total: 0,
				pending: [] as number[],
				keys: new Map<number, { amount: number; ticket: Ticket; status: Status<number> }>(),
			}]));
			// Different actor heads may be chosen in any order. Only the chosen actor's next job can run.
			const step = async () => {
				const outcome = await actors.step(Counter, { store, scope });
				if (outcome.type === 'idle') {
					expect([...queues.values()].map((queue) => queue.pending.length)).toEqual([0, 0]);
					return false;
				}
				if (outcome.type !== 'committed') throw new Error('Unexpected turn ' + outcome.type);
				const id = outcome.ticket.address.id as typeof ids[number];
				const queue = queues.get(id)!;
				const key = queue.pending.shift()!;
				const admitted = queue.keys.get(key)!;
				expect(outcome.ticket).toEqual(admitted.ticket);
				queue.total += admitted.amount;
				admitted.status = { type: 'committed', reply: queue.total };
				expect(await refs.get(id)!.status(outcome.ticket)).toEqual(admitted.status);
				return true;
			};
			for (const operation of steps) {
				if (operation.type === 'step') {
					await step();
					continue;
				}
				const { id, key, amount } = operation;
				const queue = queues.get(id)!;
				const ref = refs.get(id)!;
				const old = queue.keys.get(key);
				const submitted = ref.submit({ amount }, { key: String(key) });
				if (old && old.amount !== amount) {
					await expect(submitted).rejects.toMatchObject({ code: 'key_conflict' });
					continue;
				}
				const ticket = await submitted;
				if (old) {
					expect(ticket).toEqual(old.ticket);
					expect(await ref.status(ticket)).toEqual(old.status);
					continue;
				}
				expect(ticket.sequence).toBe(queue.next++);
				queue.keys.set(key, { amount, ticket, status: { type: 'pending' } });
				queue.pending.push(key);
			}
			while (await step()) { /* Drain each remaining head and check its receipt. */ }
		}),
		{ seed: 349245, numRuns: 60 },
	);
}

/** Exercise the old lifetime boundary and an expired receipt with the same public calls on each store. */
export async function checkRetention(
	store: ActorStore,
	advance: (address: Address) => void | Promise<void>,
): Promise<void> {
	const address = { scope: crypto.randomUUID(), kind: Counter.kind, id: 'retention' };
	const step = () => actors.step(Counter, { store, scope: address.scope });
	const actor = actors.open(Counter, { ...address, store });
	const first = await actor.submit({ amount: 1 }, { key: 'first' });
	expect(await step()).toEqual({ type: 'committed', ticket: first });
	expect(await store.compact({ ticket: first })).toBe(1);
	await advance(address);

	const ticket = await actor.submit({ amount: 2, schedule: true }, { key: 'schedule' });
	expect(ticket.sequence).toBe(4096);
	expect(await step()).toEqual({ type: 'committed', ticket });
	const scheduled = await step();
	expect(scheduled).toMatchObject({ type: 'committed', ticket: { sequence: 4097 } });
	if (scheduled.type !== 'committed') throw new Error('Expected the scheduled command to commit.');
	expect(await actor.status(scheduled.ticket)).toEqual({ type: 'committed', reply: 13 });
	expect((await actor.submit({ amount: 3 }, { key: 'next' })).sequence).toBe(4098);
	expect(await actor.submit({ amount: 1 }, { key: 'first' })).toEqual(first);
	expect(await actor.status(first)).toEqual({ type: 'expired' });
}
