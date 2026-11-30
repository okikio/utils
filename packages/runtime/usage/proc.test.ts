import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import { readFile } from 'node:fs/promises';
import { parseIo, parseNetDev, parseStat, parseStatus } from './proc.ts';

/** Read one recorded file of a fixture host. */
async function fixture(host: string, path: string): Promise<string> {
	return await readFile(new URL(`./fixtures/${host}/${path}`, import.meta.url), 'utf8');
}

describe('process usage files', () => {
	it('converts recorded clock ticks to nanoseconds', async () => {
		const cpu = parseStat(await fixture('hybrid', 'proc/self/stat'));
		expect(cpu).toEqual({ userNs: 310_000_000n, systemNs: 10_000_000n });
	});

	it('reads fields after a command name that holds spaces and parentheses', async () => {
		expect(parseStat(await fixture('v2', 'proc/self/stat'))).toEqual({ userNs: 310_000_000n, systemNs: 10_000_000n });
		expect(parseStat('12 (broken')).toEqual({ userNs: 'unavailable', systemNs: 'unavailable' });
	});

	it('reads resident and peak memory in bytes', async () => {
		expect(parseStatus(await fixture('hybrid', 'proc/self/status'))).toEqual({
			rssBytes: 75_652n * 1024n,
			peakBytes: 75_652n * 1024n,
		});
		expect(parseStatus('Name:\tx\n')).toEqual({ rssBytes: 'unavailable', peakBytes: 'unavailable' });
	});

	it('reads block-layer bytes, not page-cache characters', async () => {
		expect(parseIo(await fixture('hybrid', 'proc/self/io'))).toEqual({ readBytes: 200_704n, writeBytes: 40_960n });
		expect(parseIo(undefined)).toEqual({ readBytes: 'unavailable', writeBytes: 'unavailable' });
	});

	it('sums every interface except loopback, past 2^64 when needed', async () => {
		expect(parseNetDev(await fixture('v2', 'proc/self/net/dev'))).toEqual({
			rxBytes: 18_446_744_073_709_551_000n + 1000n,
			txBytes: 65_536n + 2000n,
		});
		expect(parseNetDev(await fixture('hybrid', 'proc/self/net/dev'))).toEqual({
			rxBytes: 2_326_583n,
			txBytes: 2_652_715n,
		});
	});
});
