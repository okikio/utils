/**
 * Compare the backends of every hash family at 64 bytes, 4 KiB and 1 MiB.
 *
 * Each trial calls one pinned entry point (`/packed` for WebAssembly, `/native`, `/portable`), so the numbers show
 * what each backend costs on this host, not which one the automatic entry picks. Modules load before timing starts.
 * @module
 */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as sha2 from './sha2/packed.ts';
import * as sha2Native from './sha2/native.ts';
import * as sha2Portable from './sha2/portable.ts';
import * as sha3 from './sha3/packed.ts';
import * as sha3Native from './sha3/native.ts';
import * as sha3Portable from './sha3/portable.ts';
import * as blake from './blake/packed.ts';
import * as blakeNative from './blake/native.ts';
import * as blakePortable from './blake/portable.ts';
import * as legacy from './legacy/packed.ts';
import * as legacyNative from './legacy/native.ts';
import * as legacyPortable from './legacy/portable.ts';
import * as national from './national/packed.ts';
import * as contest from './contest/packed.ts';
import * as fsb from './fsb/packed.ts';
import * as mac from './mac/packed.ts';
import * as fast from './fast/packed.ts';
import * as checksum from './checksum/packed.ts';
import * as checksumPortable from './checksum/portable.ts';
import { UnsupportedError } from './backend/family.ts';
import type { HashOptionsType } from './backend/family.ts';

const sizes = [64, 4096, 1 << 20];
const inputs = new Map(sizes.map((size) => [size, Uint8Array.from({ length: size }, (_, index) => index % 251)]));
const sipKey = { key: Uint8Array.from({ length: 16 }, (_, index) => index) };

/** One backend of one algorithm: a label and a synchronous hash call. */
type TrialType = readonly [label: string, run: (input: Uint8Array) => Uint8Array];

/** Keep each algorithm paired with the backends that can run it on this host. Resolve both inputs before timing. */
function compare(name: string, ...trials: (TrialType | undefined)[]): void {
	const backends = new Map(trials.filter((trial): trial is TrialType => trial !== undefined));
	group(name, () => {
		bench(`${name} $backend, $bytes bytes`, function* (state) {
			const input = inputs.get(state.get('bytes'))!;
			const call = backends.get(state.get('backend'))!;
			yield () => do_not_optimize(call(input));
		}).args({ bytes: sizes, backend: [...backends.keys()] });
	});
}

/** A trial for a pinned entry point, or none when that backend refuses the algorithm on this host. */
function trial<N extends string>(
	label: string,
	entry: {
		create(name: N, options?: HashOptionsType): { destroy(): void };
		hash(name: N, input: Uint8Array, options?: HashOptionsType): Uint8Array;
	},
	name: N,
	options?: HashOptionsType,
): TrialType | undefined {
	// Only the native algorithms depend on host support. Open and close a state without hashing a trial input.
	if (label === 'native') {
		try {
			entry.create(name, options).destroy();
		} catch (error) {
			if (error instanceof UnsupportedError) return undefined;
			throw error;
		}
	}
	return [label, (input) => entry.hash(name, input, options)];
}

await Promise.all(
	[sha2, sha3, blake, legacy, national, contest, fsb, mac, fast, checksum].map((entry) => entry.ready()),
);

compare(
	'sha256',
	trial('wasm', sha2, 'sha256'),
	trial('native', sha2Native, 'sha256'),
	trial('portable', sha2Portable, 'sha256'),
);
compare(
	'sha512',
	trial('wasm', sha2, 'sha512'),
	trial('native', sha2Native, 'sha512'),
	trial('portable', sha2Portable, 'sha512'),
);
compare(
	'sha3-256',
	trial('wasm', sha3, 'sha3-256'),
	trial('native', sha3Native, 'sha3-256'),
	trial('portable', sha3Portable, 'sha3-256'),
);
compare('kt128', trial('wasm', sha3, 'kt128'), trial('portable', sha3Portable, 'kt128'));
compare('blake3', trial('wasm', blake, 'blake3'), trial('portable', blakePortable, 'blake3'));
compare(
	'blake2b-512',
	trial('wasm', blake, 'blake2b-512'),
	trial('native', blakeNative, 'blake2b-512'),
	trial('portable', blakePortable, 'blake2b-512'),
);
compare(
	'md5',
	trial('wasm', legacy, 'md5'),
	trial('native', legacyNative, 'md5'),
	trial('portable', legacyPortable, 'md5'),
);
compare(
	'sha1',
	trial('wasm', legacy, 'sha1'),
	trial('native', legacyNative, 'sha1'),
	trial('portable', legacyPortable, 'sha1'),
);
compare('sm3', trial('wasm', national, 'sm3'));
compare('streebog256', trial('wasm', national, 'streebog256'));
compare('skein512-512', trial('wasm', contest, 'skein512-512'));
compare('whirlpool', trial('wasm', contest, 'whirlpool'));
compare('fsb256', trial('wasm', fsb, 'fsb256'));
compare('siphash-2-4', trial('wasm', mac, 'siphash-2-4', sipKey));
compare('xxh3-64', trial('wasm', fast, 'xxh3-64'));
compare('rapidhash', trial('wasm', fast, 'rapidhash'));
compare(
	'CRC-32/ISO-HDLC',
	trial('wasm', checksum, 'CRC-32/ISO-HDLC'),
	trial('portable', checksumPortable, 'CRC-32/ISO-HDLC'),
);
compare('CRC-64/NVME', trial('wasm', checksum, 'CRC-64/NVME'));

await run();
