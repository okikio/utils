/** Every backend of one algorithm returns the same digest, so a host can pick any of them. @module */
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as encoding from './encoding.ts';
// Bun shares modules between test files, and other tests need the pinned SHA-3 WebAssembly entries before ready().
// So SHA-3 goes through its automatic entry here.
import * as sha2 from './sha2/packed.ts';
import * as sha2Native from './sha2/native.ts';
import * as sha2Portable from './sha2/portable.ts';
import * as sha3 from './sha3/mod.ts';
import * as sha3Native from './sha3/native.ts';
import * as sha3Portable from './sha3/portable.ts';
import * as blake from './blake/packed.ts';
import * as blakeNative from './blake/native.ts';
import * as blakePortable from './blake/portable.ts';
import * as legacy from './legacy/packed.ts';
import * as legacyNative from './legacy/native.ts';
import * as legacyPortable from './legacy/portable.ts';
import * as checksum from './checksum/packed.ts';
import * as checksumPortable from './checksum/portable.ts';

/** Around the block sizes (64 to 136 bytes), the 1,024-byte BLAKE3 chunk, and one larger input. */
const lengths = [0, 1, 63, 64, 65, 135, 136, 137, 1023, 1024, 1025, 70_000];
const inputs = lengths.map((length) => Uint8Array.from({ length }, (_, index) => index % 251));

/** The part of an entry point that this comparison calls. */
interface EntryType<Name extends string> {
	/** Load the backend. */
	ready(): Promise<void>;
	/** Hash complete input. */
	hash(name: Name, input: Uint8Array): Uint8Array;
	/** Start a state that takes the input in parts. */
	create(name: Name): { update(input: Uint8Array): unknown; digest(): Uint8Array };
}

/** Digest one input whole and in 37-byte parts. */
function digests<Name extends string>(entry: EntryType<Name>, name: Name, input: Uint8Array): readonly string[] {
	const state = entry.create(name);
	for (let offset = 0; offset < input.length; offset += 37) state.update(input.subarray(offset, offset + 37));
	return [encoding.hex(entry.hash(name, input)), encoding.hex(state.digest())];
}

/** Tell a documented refusal apart from any other failure, which must fail the test. */
function supports<Name extends string>(entry: EntryType<Name>, name: Name): boolean {
	try {
		entry.create(name);
		return true;
	} catch (error) {
		if (error instanceof sha2.UnsupportedError) return false;
		throw error;
	}
}

/** Compare the entries with each other. A host algorithm from `node:crypto` is the independent answer. */
function agrees<Name extends string>(name: Name, entries: readonly EntryType<Name>[], host?: string): void {
	it(`${name}: ${entries.length} backends${host === undefined ? '' : ' and node:crypto'}`, async () => {
		await Promise.all(entries.map((entry) => entry.ready()));
		// A host may lack an algorithm, as Bun's node:crypto lacks BLAKE2b states. A native entry must then refuse it.
		const available = entries.filter((entry) => supports(entry, name));
		expect(available.length).toBeGreaterThan(1);
		for (const input of inputs) {
			const expected = host === undefined
				? encoding.hex(entries[0]!.hash(name, input))
				: createHash(host).update(input).digest('hex');
			for (const entry of available) expect(digests(entry, name, input)).toEqual([expected, expected]);
		}
	});
}

describe('hash backends agree', () => {
	agrees('sha256', [sha2, sha2Native, sha2Portable], 'sha256');
	agrees('sha512', [sha2, sha2Native, sha2Portable], 'sha512');
	agrees('sha3-256', [sha3, sha3Native, sha3Portable], 'sha3-256');
	agrees('kt128', [sha3, sha3Portable]);
	agrees('blake2b-512', [blake, blakeNative, blakePortable], 'blake2b512');
	agrees('blake3', [blake, blakePortable]);
	agrees('md5', [legacy, legacyNative, legacyPortable], 'md5');
	agrees('sha1', [legacy, legacyNative, legacyPortable], 'sha1');
	agrees('CRC-32/ISO-HDLC', [checksum, checksumPortable]);
});
