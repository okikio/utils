import { strictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
/** Parsing is pure; a live reading adds the file reads the host needs. */
import { parseNetDev, parseStat, parseStatus } from './proc.ts';
import { read } from './mod.ts';

const v2 = fileURLToPath(new URL('./fixtures/v2/', import.meta.url));
const file = (path: string) => readFileSync(new URL(`./fixtures/v2/${path}`, import.meta.url), 'utf8');
const stat = file('proc/self/stat');
const status = file('proc/self/status');
const net = file('proc/self/net/dev');
strictEqual(parseStat(stat).userNs, 310_000_000n);
strictEqual((await read({ cgroup: true }, { root: v2 })).cpu.userNs, 2_000_000_000n);

group('usage parsing', () => {
	bench('stat, status and net/dev text', () => {
		do_not_optimize(parseStat(stat));
		do_not_optimize(parseStatus(status));
		do_not_optimize(parseNetDev(net));
	});
});
group('usage reading from recorded files', () => {
	bench('process reading', async () => do_not_optimize(await read({ pid: 'self' }, { root: v2 })));
	bench('cgroup reading', async () => do_not_optimize(await read({ cgroup: true }, { root: v2 })));
});
await run();
