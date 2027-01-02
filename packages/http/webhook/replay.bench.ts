/** Authentication cost versus an explicit borrowed atomic admission call, with prepared rotation keys. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { encodeBase64 } from '@std/encoding/base64';
import { protect } from '@okikio/http/webhook';
import * as standard from '@okikio/http/webhook/standard';

const counts = [1, 2, 8];
const sizes = [1024, 1024 * 1024];
const dimensions = { size: sizes, count: counts };

/** Sign with the last key in each rotation. Both paths verify the same prepared body and headers. */
async function prepare(count: number) {
	const secrets = Array.from(
		{ length: count },
		(_, index) => 'whsec_' + encodeBase64(new Uint8Array(32).fill(index + 1)),
	);
	const signer = standard.create({ secret: secrets.at(-1)! });
	const verifier = standard.create({ secrets });

	async function signedBody(size: number) {
		const body = new Uint8Array(size);
		const input = {
			body,
			headers: new Headers(await signer.sign({ id: 'benchmark-event', body, timestamp: 1000 })),
			now: new Date(1000_000),
		};

		const protectedVerifier = protect(verifier, {
			namespace: 'bench',
			maximumIdentityBytes: 128,
			maximumAgeSeconds: 300,
			maximumFutureSeconds: 300,
			store: {
				claim: () => {
					return false;
				},
			},
		});

		return { input, protectedVerifier };
	}
	const bodies = new Map<number, Awaited<ReturnType<typeof signedBody>>>();
	for (const size of sizes) bodies.set(size, await signedBody(size));
	return { bodies, verifier };
}

const fixtures = new Map<number, Awaited<ReturnType<typeof prepare>>>();
for (const count of counts) fixtures.set(count, await prepare(count));

group('webhook', () => {
	bench('signature then duplicate admission, $count authorized keys; $size body bytes', function* (state) {
		const { bodies } = fixtures.get(state.get('count'))!;
		const { input, protectedVerifier } = bodies.get(state.get('size'))!;
		yield async () => do_not_optimize(await protectedVerifier.verify(input));
	}).args(dimensions);
	bench('existing bounded verifier reference, $count authorized keys; $size body bytes', function* (state) {
		const { bodies, verifier } = fixtures.get(state.get('count'))!;
		const { input } = bodies.get(state.get('size'))!;
		yield async () => do_not_optimize(await verifier.verify(input));
	}).args(dimensions);
});
await run();
