import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parsePath, parsePressure, readCgroup } from './cgroup.ts';

/** Root directory of one recorded host. */
function root(host: string): string {
	return fileURLToPath(new URL(`./fixtures/${host}/`, import.meta.url));
}

describe('cgroup v2 usage files', () => {
	it('finds the unified path and ignores cgroup v1 lines', () => {
		expect(parsePath('0::/system.slice/worker.service\n')).toBe('/system.slice/worker.service');
		expect(parsePath('4:memory:/a\n1:cpu:/\n')).toBeUndefined();
	});

	it('reads exact cgroup counters, memory levels and pressure', async () => {
		const group = await readCgroup(root('v2'));
		expect(group.cpu).toEqual({ userNs: 2_000_000_000n, systemNs: 500_000_000n, throttledNs: 35_000_000n });
		expect(group.memory).toEqual({ rssBytes: 52_428_800n, peakBytes: 104_857_600n, currentBytes: 73_400_320n });
		expect(group.io).toEqual({ readBytes: 1_050_624n, writeBytes: 12_288n });
		expect(group.pressure).toEqual({ cpuSomeAvg10: 12.25, memorySomeAvg10: 1.5, ioSomeAvg10: 1.5 });
	});

	it('gives unavailable counters on a host whose unified hierarchy holds no controllers', async () => {
		const group = await readCgroup(root('hybrid'));
		expect(group.cpu.userNs).toBe('unavailable');
		expect(group.memory.currentBytes).toBe('unavailable');
		expect(group.io.readBytes).toBe('unavailable');
		expect(group.pressure).toBeUndefined();
	});

	it('reads only the some line of a pressure file', () => {
		expect(parsePressure('full avg10=9.00 avg60=0 avg300=0 total=0\n')).toBeUndefined();
	});
});
