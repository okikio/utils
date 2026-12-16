// @installed-consumer: Verify typed actor admission, receipt observation and worker failure through public exports.
import { deepStrictEqual, rejects, strictEqual } from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';
import type { Claim, Store } from '@okikio/workflow/actors';

const address = { scope: 'shop', kind: 'counter', id: 'orders' };
const ticket = { address, version: 'v1', key: 'order-1', sequence: 1 };
const command = { amount: 2, note: 'confirmed' };
const claim: Claim = { ticket, generation: 1, state: 0, message: command };
const counter = actors.define({
	kind: address.kind,
	version: ticket.version,
	state: schema.number(),
	message: schema.object({ amount: schema.number(), note: schema.string() }),
	reply: schema.number(),
	initial: 0,
	receive: (state, message) => ({ state: state + message.amount, reply: state + message.amount }),
});

/** Supply only the storage operations that each test expects the public API to call. */
function store(operations: Partial<Store>): Store {
	const unexpected = (): never => {
		throw new Error('Unexpected store operation');
	};
	return {
		submit: unexpected,
		status: unexpected,
		take: unexpected,
		finish: unexpected,
		block: unexpected,
		...operations,
	};
}

describe('Actors', () => {
	it('captures the command before the first await and fingerprints its logical value', async () => {
		const input = { ...command };
		const seen: string[] = [];
		const actor = actors.open(counter, {
			...address,
			store: store({
				submit(admission) {
					deepStrictEqual(Object.assign({}, admission.message), command);
					seen.push(admission.fingerprint);
					return Promise.resolve(ticket);
				},
			}),
		});
		const submitted = actor.submit(input, { key: ticket.key });
		input.amount = 500;
		deepStrictEqual(await submitted, ticket);
		await actor.submit({ note: 'confirmed', amount: 2 }, { key: ticket.key });
		strictEqual(seen.length, 2);
		strictEqual(seen[1], seen[0]);
	});

	it('rejects invalid messages, names and tickets before contacting storage', async () => {
		const actor = actors.open(counter, { ...address, store: store({}) });
		await rejects(actor.submit({ amount: 2, note: 'bad\0text' }, { key: ticket.key }), { code: 'payload' });
		await rejects(actor.submit(command, { key: '   ' }), { name: 'SchemaValidationError' });
		await rejects(actor.status({ ...ticket, address: { ...address, scope: 'elsewhere' } }), /different actor/u);
	});

	it('observes the original ticket even when the caller reuses its input object', async () => {
		const input = { ...ticket, address: { ...address } };
		let polls = 0;
		const actor = actors.open(counter, {
			...address,
			store: store({
				async status(checked) {
					deepStrictEqual({ ...checked, address: { ...checked.address } }, ticket);
					if (++polls === 1) {
						input.address.id = 'another-actor';
						input.key = 'another-command';
						return { type: 'pending' };
					}
					return { type: 'committed', reply: 2 };
				},
			}),
		});
		deepStrictEqual(await actor.wait(input, { intervalMs: 1, signal: AbortSignal.timeout(5000) }), {
			type: 'committed',
			reply: 2,
		});
		strictEqual(polls, 2);
	});

	it('stops observing on abort and leaves the store state untouched', async () => {
		const controller = new AbortController();
		const reason = new Error('request disconnected');
		const read = Promise.withResolvers<Awaited<ReturnType<Store['status']>>>();
		let reads = 0;
		const actor = actors.open(counter, {
			...address,
			store: store({
				status() {
					reads++;
					return read.promise;
				},
			}),
		});
		const waiting = actor.wait(ticket, { signal: controller.signal });
		controller.abort(reason);
		await rejects(waiting, (error) => error === reason);
		// The query can still finish or fail after the caller receives its cancellation.
		read.reject(new Error('later database read failure'));
		strictEqual(reads, 1);
	});

	it('propagates an unknown commit outcome without calling block', async () => {
		const failure = new Error('connection closed while committing');
		await rejects(
			actors.step(counter, {
				scope: address.scope,
				store: store({
					take: () => Promise.resolve(claim),
					finish: (_, value) => {
						deepStrictEqual(value, { state: 2, reply: 2 });
						return Promise.reject(failure);
					},
				}),
			}),
			(error) => error === failure,
		);
	});

	it('blocks a thenable returned by an untyped handler without trying to commit it', async () => {
		// Simulate JavaScript, where users can bypass the synchronous return type.
		const receive = (async () => {
			throw new Error('accidental async handler');
		}) as unknown as typeof counter.receive;
		const result = await actors.step({ ...counter, receive }, {
			scope: address.scope,
			store: store({
				take: () => Promise.resolve(claim),
				block: (checked) => {
					strictEqual(checked, claim);
					return Promise.resolve(true);
				},
			}),
		});
		strictEqual(result.type, 'blocked');
	});

	it('passes a checked alarm to settlement and refuses a store that cannot persist it', async () => {
		const definition = actors.define({
			...counter,
			receive: (state, message) => ({
				state: state + message.amount,
				reply: state + message.amount,
				alarm: { at: 20, message },
			}),
		});
		const options = { scope: address.scope };
		const take = () => Promise.resolve(claim);
		const committed = await actors.step(definition, {
			...options,
			store: store({
				alarms: true,
				take,
				finish: (_, turn) => {
					strictEqual(turn.alarm?.at, 20);
					deepStrictEqual(Object.assign({}, turn.alarm?.message), command);
					return Promise.resolve(true);
				},
			}),
		});
		strictEqual(committed.type, 'committed');
		const refused = await actors.step(definition, {
			...options,
			store: store({ take, block: () => Promise.resolve(true) }),
		});
		strictEqual(refused.type, 'blocked');
	});
});
