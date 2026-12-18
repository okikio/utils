import * as codecs from '@okikio/schema/codec';
import * as schemaCore from '@okikio/schema';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { ProcessChannelSource } from '../types.ts';

/** Create a tiny Standard Schema contract for protocol fixtures. */
function schema<Value>(check: (value: unknown) => value is Value, message: string): StandardSchemaV1<unknown, Value> {
	return schemaCore.guard(check, message);
}

/** Check the request payload before channel delivery. */
const RequestSchema = schema(
	(value): value is Readonly<{ readonly value: string }> =>
		typeof value === 'object' && value !== null && typeof (value as { value?: unknown }).value === 'string',
	'Expected a request value.',
);

/** Check the response payload before channel delivery. */
const ResponseSchema = schema(
	(value): value is Readonly<{ readonly upper: string }> =>
		typeof value === 'object' && value !== null && typeof (value as { upper?: unknown }).upper === 'string',
	'Expected an uppercase response.',
);

/** Check the notice payload before channel delivery. */
const NoticeSchema = schema(
	(value): value is Readonly<{ readonly phase: string }> =>
		typeof value === 'object' && value !== null && typeof (value as { phase?: unknown }).phase === 'string',
	'Expected a notice phase.',
);

/** Check the call request payload before channel delivery. */
const CallRequestSchema = schema(
	(value): value is Readonly<{ readonly permission: string }> =>
		typeof value === 'object' && value !== null && typeof (value as { permission?: unknown }).permission === 'string',
	'Expected a permission request.',
);

/** Check the call response payload before channel delivery. */
const CallResponseSchema = schema(
	(value): value is Readonly<{ readonly allowed: boolean }> =>
		typeof value === 'object' && value !== null && typeof (value as { allowed?: unknown }).allowed === 'boolean',
	'Expected a permission decision.',
);

/** Build two connected byte streams and a borrowed fake Process around the parent side. */
function pair() {
	const parentToChild = new TransformStream<Uint8Array, Uint8Array>();
	const childToParent = new TransformStream<Uint8Array, Uint8Array>();
	const process = Object.freeze({
		pid: 42,
		tree: 'direct-child' as const,
		stdin: parentToChild.writable,
		stdout: childToParent.readable,
		events: {} as never,
		wait: async () => ({ code: 0, success: true }),
		signal() {},
		stop: async () => {},
		async [Symbol.asyncDispose]() {},
	}) satisfies ProcessChannelSource;
	return { process, input: parentToChild.readable, output: childToParent.writable };
}

/** Hold one external validator until its test explicitly releases and joins it. */
function validationGate<Value>(base: StandardSchemaV1<unknown, Value>, signal: AbortSignal) {
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const completed = Promise.withResolvers<void>();
	let calls = 0;
	const abort = () => {
		release.resolve();
		entered.resolve();
	};
	signal.addEventListener('abort', abort, { once: true });
	const contract: StandardSchemaV1<unknown, Value> = {
		'~standard': {
			version: 1,
			vendor: 'gated-test',
			async validate(value) {
				calls += 1;
				entered.resolve();
				try {
					await release.promise;
					return await base['~standard'].validate(value);
				} finally {
					completed.resolve();
				}
			},
		},
	};
	return {
		contract: codecs.identity(contract),
		entered: entered.promise,
		completed: completed.promise,
		release() {
			signal.removeEventListener('abort', abort);
			release.resolve();
		},
		calls: () => calls,
	};
}

/** Observe rejection immediately so cleanup never leaves an unhandled request. */
function outcome<Value>(value: Promise<Value>) {
	return value.then(
		(value) => ({ type: 'success' as const, value }),
		(reason: unknown) => ({ type: 'rejected' as const, reason }),
	);
}
export {
	CallRequestSchema,
	CallResponseSchema,
	NoticeSchema,
	outcome,
	pair,
	RequestSchema,
	ResponseSchema,
	validationGate,
};
