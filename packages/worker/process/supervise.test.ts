import { expect } from '@std/expect';
import { it } from 'node:test';
import nodeProcess from 'node:process';
import * as context from '@okikio/context';
import * as node from '@okikio/runtime/node/process';
import * as deno from '@okikio/runtime/deno/process';
import * as process from './mod.ts';

const isDeno = 'Deno' in globalThis;
const evaluate = isDeno ? 'eval' : '-e';
const adapter = isDeno ? deno.create() : node.create();

it(
	'replaces an exited native process and reports the exit after the budget runs out',
	{ timeout: 10_000 },
	async () => {
		await using ctx = context.create({ id: 'supervised-exit' });
		await using child = process.supervise(ctx, adapter, {
			command: nodeProcess.execPath,
			clearEnv: true,
			arguments: [evaluate, 'import process from "node:process"; process.exit(23);'],
		}, { maximumRestarts: 1, backoff: 0 });
		const ready: number[] = [];
		using _observed = child.events.subscribe((event) => {
			if (event.status === 'ready') ready.push(event.generation);
		});
		await child.ready;
		expect(await child.closed).toMatchObject({
			status: 'exhausted',
			attempts: 2,
			reason: { code: 23, success: false },
		});
		expect(ready).toEqual([0, 1]);
	},
);

it('joins native shutdown on request without starting a replacement', { timeout: 10_000 }, async () => {
	await using ctx = context.create({ id: 'supervised-stop' });
	await using child = process.supervise(ctx, adapter, {
		command: nodeProcess.execPath,
		clearEnv: true,
		arguments: [evaluate, 'setInterval(() => {}, 1000);'],
		shutdown: { graceMs: 100, forceMs: 1000 },
	}, { maximumRestarts: 3, backoff: 0 });
	await child.ready;
	await child.stop('owner stopped');
	expect(await child.closed).toEqual({ status: 'stopped', attempts: 1, reason: 'owner stopped' });
});
