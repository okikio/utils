import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';
import * as sqlite from './mod.ts';

it('reclaims the work of a killed process from a file opened on an independent SQLite connection', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'utils-actor-restart-'));
	const path = join(directory, 'actors.sqlite');
	try {
		const scope = 'sqlite-restart';
		const Counter = actors.define({
			kind: 'counter',
			version: '1',
			state: schema.number(),
			message: schema.number(),
			reply: schema.number(),
			initial: 0,
			receive(value, amount) {
				return { state: value + amount, reply: value + amount };
			},
		});
		using database = new DatabaseSync(path);
		database.exec('PRAGMA journal_mode = WAL');
		sqlite.migrate({ database });
		const store = sqlite.open({ database });
		const actor = actors.open(Counter, { store, scope, id: 'shared' });
		const ticket = await actor.submit(5, { key: 'recover' });
		const child = fork(fileURLToPath(new URL('./fixtures/worker.ts', import.meta.url)), [path], { execArgv: [] });
		// Use an explicit acquisition barrier so the test cannot pass by killing a worker that did not claim anything.
		const exited = once(child, 'exit');
		const pending = [];
		try {
			const [observed] = await once(child, 'message', { signal: AbortSignal.timeout(10_000) });
			expect(observed).toEqual(ticket);
			for (let index = 0; index < 8; index++) pending.push(await actor.submit(1, { key: `while-held-${index}` }));
		} finally {
			child.kill('SIGKILL');
			await exited;
		}
		using replacement = new DatabaseSync(path);
		const peer = sqlite.open({ database: replacement });
		expect(await peer.take({ scope, kind: Counter.kind, version: Counter.version }, 30_000)).toBeUndefined();
		replacement.exec('UPDATE utils_actor_states SET ready = 0');
		expect(await actors.step(Counter, { store: peer, scope })).toMatchObject({ type: 'committed', ticket });
		expect(await actor.status(ticket)).toEqual({ type: 'committed', reply: 5 });
		for (const [index, next] of pending.entries()) {
			expect(await actors.step(Counter, { store: peer, scope })).toMatchObject({ type: 'committed', ticket: next });
			expect(await actor.status(next)).toEqual({ type: 'committed', reply: 6 + index });
		}
		using reopened = new DatabaseSync(path);
		const restored = actors.open(Counter, { store: sqlite.open({ database: reopened }), scope, id: 'shared' });
		expect(await restored.submit(5, { key: 'recover' })).toEqual(ticket);
		expect(await restored.status(ticket)).toEqual({ type: 'committed', reply: 5 });
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
