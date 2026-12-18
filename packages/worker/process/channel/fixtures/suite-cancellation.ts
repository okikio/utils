import * as codecs from '@okikio/schema/codec';
import { expect } from '@std/expect';
import { it } from 'node:test';
import * as context from '@okikio/context';
import * as channel from '../mod.ts';
import { pair, RequestSchema, ResponseSchema } from './suite-fixture.ts';

/** Register the suite cancellation cases in the parent suite. */
export function registerCases() {
	it(
		'keeps cancelled process requests reserved until child cleanup acknowledges release',
		{ timeout: 5_000 },
		async () => {
			await using owner = context.create({ id: 'process-receipt-owner' });
			await using requestCtx = context.child(owner, { id: 'process-receipt-request' });
			const transport = pair();
			const protocol = channel.protocol({ request: RequestSchema, response: ResponseSchema });
			const started = Promise.withResolvers<void>();
			const cleaning = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			await using _server = channel.serve({
				input: transport.input,
				output: transport.output,
				protocol,
				async run(_request, ctx) {
					ctx.defer(async () => {
						cleaning.resolve();
						await release.promise;
					});
					started.resolve();
					await context.waitFor(ctx, () => () => {});
					return { upper: 'UNREACHABLE' };
				},
			});
			await using client = channel.open(owner, transport.process, { protocol, cancelMs: 4_000 });
			let settled = false;
			const pending = client.request(requestCtx, { value: 'cancel' }).catch((error: unknown) => {
				settled = true;
				throw error;
			});
			void pending.catch(() => {});
			await started.promise;
			context.cancel(requestCtx);
			await cleaning.promise;
			await Promise.resolve();
			expect(settled).toBe(false);
			release.resolve();
			await expect(pending).rejects.toBeInstanceOf(context.ContextCancelledError);
		},
	);

	it('negotiates real byte-framed streams before encoding and fails closed on missing required features', async () => {
		for (const mismatch of [false, true]) {
			const transport = pair();
			const compatibility = { contract: 'process.negotiation', version: 1, features: ['echo'], required: ['echo'] };
			const contract = channel.protocol({
				request: codecs.identity(RequestSchema),
				response: codecs.identity(ResponseSchema),
				compatibility,
			});
			await using ctx = context.create({ id: 'process-negotiation' });
			await using _server = channel.serve({
				input: transport.input,
				output: transport.output,
				protocol: channel.protocol({
					...contract,
					compatibility: { ...compatibility, features: mismatch ? [] : ['echo'] },
				}),
				maximumRequests: 1,
				run: (value) => ({ upper: value.value.toUpperCase() }),
			});
			await using caller = channel.open(ctx, transport.process, { protocol: contract, maximumRequests: 1 });
			const result = caller.request(ctx, { value: 'hello' });
			await expect(caller.request(ctx, { value: 'excess' })).rejects.toThrow(RangeError);
			if (mismatch) await expect(result).rejects.toThrow();
			else expect(await result).toEqual({ upper: 'HELLO' });
		}
	});

	it('joins process host finalization once and rejects closed when cleanup throws undefined', async () => {
		for (const failed of [false, true]) {
			const pipes = pair(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
			let calls = 0;
			const server = channel.serve({
				input: pipes.input,
				output: pipes.output,
				protocol: channel.protocol({ request: RequestSchema, response: ResponseSchema }),
				run: (request) => ({ upper: request.value }),
				async finalize() {
					calls++;
					entered.resolve();
					await release.promise;
					if (failed) throw undefined;
				},
			});
			const observed = server.closed.then(() => false, () => true);
			const closing = server.close();
			const stopped = closing.then(() => false, () => true);
			await entered.promise;
			const disposed = server[Symbol.asyncDispose]().then(() => false, () => true);
			// A second caller joins the same failing receipt; attach its rejection before releasing the hook.
			const repeated = server.close().then(() => false, () => true);
			release.resolve();
			expect(await stopped).toBe(failed);
			expect(await repeated).toBe(failed);
			expect(await disposed).toBe(failed);
			expect(await observed).toBe(failed);
			expect(calls).toBe(1);
		}
	});
}
