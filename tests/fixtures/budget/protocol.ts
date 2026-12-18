/** Exact binary contract shared by the native public transport benchmark's parent and Worker. */
import * as schema from '@okikio/schema';
import * as protocol from '@okikio/worker/protocol';
/** Validate bytes values at the fixture boundary. */
export const BytesSchema = schema.guard((value: unknown): value is Uint8Array => value instanceof Uint8Array);
/** Message contract shared by the fixture and its host. */
export const Protocol = protocol.define({
	compatibility: { contract: 'bench.worker.bytes', version: 1, features: ['transfer'], required: ['transfer'] },
	request: BytesSchema,
	response: schema.number(),
});
