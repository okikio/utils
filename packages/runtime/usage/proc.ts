/**
 * Read process usage from Linux `/proc/<pid>/` files.
 *
 * Each parser takes the text of one file and returns exact counters. A file that is absent or cannot be read gives
 * `'unavailable'` counters, so a host without `/proc` or without permission still gives a complete reading.
 *
 * @module
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CounterType } from './types.ts';

/**
 * Clock ticks per second in `/proc/<pid>/stat`.
 *
 * Linux reports CPU times to user space in units of `USER_HZ`, which is 100 on every architecture Linux supports
 * today. One tick is therefore 10 milliseconds; that is the resolution of process CPU time.
 */
export const USER_HZ = 100n;

/** Nanoseconds in one `USER_HZ` tick. */
const TICK_NS = 1_000_000_000n / USER_HZ;

/** Read one text file, or give undefined when it is absent or unreadable. */
export async function text(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, 'utf8');
	} catch {
		return undefined;
	}
}

/** Parse decimal integer text, or give `'unavailable'` when it is not one. */
export function counter(value: string | undefined): CounterType {
	if (value === undefined || !/^\d+$/u.test(value)) return 'unavailable';
	return BigInt(value);
}

/**
 * Parse user and system CPU time from `/proc/<pid>/stat`.
 *
 * The second field is the command name in parentheses, and it can itself hold spaces and parentheses. Parsing starts
 * after the last `)`, where field 3 (state) begins; utime and stime are fields 14 and 15.
 */
export function parseStat(input: string | undefined): { readonly userNs: CounterType; readonly systemNs: CounterType } {
	const end = input?.lastIndexOf(')') ?? -1;
	if (input === undefined || end < 0) return { userNs: 'unavailable', systemNs: 'unavailable' };
	const fields = input.slice(end + 1).trim().split(/\s+/u);
	const user = counter(fields[11]);
	const system = counter(fields[12]);
	return {
		userNs: user === 'unavailable' ? user : user * TICK_NS,
		systemNs: system === 'unavailable' ? system : system * TICK_NS,
	};
}

/** Parse resident and peak resident memory from `/proc/<pid>/status`, in bytes. */
export function parseStatus(
	input: string | undefined,
): { readonly rssBytes: CounterType; readonly peakBytes: CounterType } {
	return { rssBytes: kilobytes(input, 'VmRSS'), peakBytes: kilobytes(input, 'VmHWM') };
}

/** Read one `<Name>: <n> kB` line as bytes. */
function kilobytes(input: string | undefined, name: string): CounterType {
	const match = input?.match(new RegExp(`^${name}:\\s+(\\d+)\\s+kB$`, 'mu'));
	return match?.[1] === undefined ? 'unavailable' : BigInt(match[1]) * 1024n;
}

/**
 * Parse storage bytes from `/proc/<pid>/io`.
 *
 * `read_bytes` and `write_bytes` count bytes that reached the block layer, not page-cache reads. Reading this file
 * for another user's process needs ptrace access; without it the counters are unavailable.
 */
export function parseIo(
	input: string | undefined,
): { readonly readBytes: CounterType; readonly writeBytes: CounterType } {
	return { readBytes: keyed(input, 'read_bytes'), writeBytes: keyed(input, 'write_bytes') };
}

/** Read one `<key>: <n>` line. */
function keyed(input: string | undefined, key: string): CounterType {
	return counter(input?.match(new RegExp(`^${key}:\\s+(\\d+)$`, 'mu'))?.[1]);
}

/**
 * Parse received and sent bytes from `/proc/<pid>/net/dev`, summed over every interface except `lo`.
 *
 * Each data line is `<name>: <16 counters>`. Receive bytes are counter 1 and transmit bytes are counter 9.
 */
export function parseNetDev(
	input: string | undefined,
): { readonly rxBytes: CounterType; readonly txBytes: CounterType } {
	if (input === undefined) return { rxBytes: 'unavailable', txBytes: 'unavailable' };
	let receivedBytes = 0n;
	let sentBytes = 0n;
	for (const line of input.split('\n').slice(2)) {
		const colon = line.indexOf(':');
		if (colon < 0 || line.slice(0, colon).trim() === 'lo') continue;
		const fields = line.slice(colon + 1).trim().split(/\s+/u);
		const received = counter(fields[0]);
		const sent = counter(fields[8]);
		if (received === 'unavailable' || sent === 'unavailable') return { rxBytes: 'unavailable', txBytes: 'unavailable' };
		receivedBytes += received;
		sentBytes += sent;
	}
	return { rxBytes: receivedBytes, txBytes: sentBytes };
}

/** Read every process file of one pid under a root. */
export async function readProcess(root: string, pid: number | 'self') {
	const base = join(root, 'proc', String(pid));
	const [stat, status, io, net] = await Promise.all([
		text(join(base, 'stat')),
		text(join(base, 'status')),
		text(join(base, 'io')),
		text(join(base, 'net', 'dev')),
	]);
	return { cpu: parseStat(stat), memory: parseStatus(status), io: parseIo(io), net: parseNetDev(net) };
}
