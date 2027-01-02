import { it } from 'node:test';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as local from '@okikio/worker/local';

it('refuses excess work and stops only after the active request has joined cleanup', async () => {
	await using ctx = context.create({ id: 'owner' });
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const effects: string[] = [];
	await using worker = local.start(ctx, async (request, value: string) => {
		request.defer(() => {
			effects.push('cleanup');
		});
		entered.resolve();
		await release.promise;
		effects.push('return');
		return value;
	});
	const request = worker.request(ctx, 'first').catch((reason: unknown) => reason);
	await entered.promise;
	await expect(worker.request(ctx, 'second')).rejects.toBeInstanceOf(local.UnavailableError);
	const stopped = worker.stop('shutdown');
	expect(effects).toEqual([]);
	release.resolve();
	await stopped;
	await request;
	expect(effects).toEqual(['return', 'cleanup']);
	expect(await worker.closed).toEqual({ status: 'stopped', reason: 'shutdown' });
});

it('lets a later request run after caller cancellation, but stops on a handler crash', async () => {
	await using ctx = context.create({ id: 'owner' });
	await using caller = context.child(ctx);
	await using worker = local.start(ctx, async (request, value: number) => {
		if (value === 0) await request.clock.sleep(10_000, request.signal);
		if (value < 0) throw new Error('handler crashed');
		return value * 2;
	});
	const admitted = worker.request(caller, 0);
	context.cancel(caller, 'caller went away');
	await expect(admitted).rejects.toThrow();
	expect(await worker.request(ctx, 2)).toBe(4);
	await expect(worker.request(ctx, -1)).rejects.toThrow('handler crashed');
	expect(await worker.closed).toMatchObject({ status: 'stopped', reason: new Error('handler crashed') });
	await expect(worker.request(ctx, 1)).rejects.toBeInstanceOf(local.UnavailableError);
});

it('reports unconfirmed cleanup even when the request handler also fails', async () => {
	await using ctx = context.create({ id: 'cleanup' });
	const worker = local.start(ctx, (request) => {
		request.defer(() => {
			throw new Error('cleanup failed');
		});
		throw new Error('handler failed');
	});
	await expect(worker.request(ctx, undefined)).rejects.toMatchObject({
		errors: [new Error('handler failed'), new Error('cleanup failed')],
	});
	expect(await worker.closed).toMatchObject({ status: 'failed' });
});
