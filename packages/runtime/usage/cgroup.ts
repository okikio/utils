/**
 * Read cgroup v2 usage of the current process.
 *
 * `/proc/self/cgroup` names the cgroup in its `0::<path>` line. The files under `/sys/fs/cgroup/<path>/` count every
 * process in that cgroup, such as every process of one container. A host with only cgroup v1, or a cgroup without a
 * controller, gives `'unavailable'` counters for what it cannot read.
 *
 * @module
 */
import { join } from 'node:path';
import { counter, text } from './proc.ts';
import type { CounterType, PressureType } from './types.ts';

/** Find the cgroup v2 path in `/proc/self/cgroup` text, or undefined on a host without cgroup v2. */
export function parsePath(input: string | undefined): string | undefined {
	const line = input?.split('\n').find((value) => value.startsWith('0::'));
	return line === undefined ? undefined : line.slice(3).trim();
}

/** Read `<key> <n>` lines, as in `cpu.stat` and `memory.stat`. */
export function parseFlat(input: string | undefined): ReadonlyMap<string, bigint> {
	const output = new Map<string, bigint>();
	for (const line of input?.split('\n') ?? []) {
		const [key, value] = line.trim().split(/\s+/u);
		if (key !== undefined && value !== undefined && /^\d+$/u.test(value)) output.set(key, BigInt(value));
	}
	return output;
}

/** Parse CPU time from `cpu.stat`, converting microseconds to nanoseconds. */
export function parseCpu(input: string | undefined): {
	readonly userNs: CounterType;
	readonly systemNs: CounterType;
	readonly throttledNs: CounterType;
} {
	const values = parseFlat(input);
	const ns = (key: string): CounterType => {
		const value = values.get(key);
		return value === undefined ? 'unavailable' : value * 1000n;
	};
	return { userNs: ns('user_usec'), systemNs: ns('system_usec'), throttledNs: ns('throttled_usec') };
}

/** Sum read and written bytes over every device line of `io.stat`. */
export function parseIo(
	input: string | undefined,
): { readonly readBytes: CounterType; readonly writeBytes: CounterType } {
	if (input === undefined) return { readBytes: 'unavailable', writeBytes: 'unavailable' };
	let read = 0n;
	let write = 0n;
	for (const line of input.split('\n')) {
		read += BigInt(line.match(/\brbytes=(\d+)/u)?.[1] ?? '0');
		write += BigInt(line.match(/\bwbytes=(\d+)/u)?.[1] ?? '0');
	}
	return { readBytes: read, writeBytes: write };
}

/** Read `avg10` of the `some` line of one pressure file, or undefined when absent. */
export function parsePressure(input: string | undefined): number | undefined {
	const value = input?.match(/^some avg10=(\d+(?:\.\d+)?)/mu)?.[1];
	return value === undefined ? undefined : Number(value);
}

/** Read every cgroup file of the current process under a root. */
export async function readCgroup(root: string): Promise<{
	readonly cpu: ReturnType<typeof parseCpu>;
	readonly memory: {
		readonly rssBytes: CounterType;
		readonly peakBytes: CounterType;
		readonly currentBytes: CounterType;
	};
	readonly io: ReturnType<typeof parseIo>;
	readonly pressure?: PressureType;
}> {
	const path = parsePath(await text(join(root, 'proc', 'self', 'cgroup')));
	const base = path === undefined ? undefined : join(root, 'sys', 'fs', 'cgroup', path);
	const read = (name: string) => base === undefined ? Promise.resolve(undefined) : text(join(base, name));
	const [cpu, current, peak, memory, io, cpuPressure, memoryPressure, ioPressure] = await Promise.all([
		read('cpu.stat'),
		read('memory.current'),
		read('memory.peak'),
		read('memory.stat'),
		read('io.stat'),
		read('cpu.pressure'),
		read('memory.pressure'),
		read('io.pressure'),
	]);
	const anon = parseFlat(memory).get('anon');
	const pressure = [parsePressure(cpuPressure), parsePressure(memoryPressure), parsePressure(ioPressure)];
	const hasPressure = pressure.every((value) => value !== undefined);
	return {
		cpu: parseCpu(cpu),
		memory: {
			rssBytes: anon ?? 'unavailable',
			peakBytes: counter(peak?.trim()),
			currentBytes: counter(current?.trim()),
		},
		io: parseIo(io),
		...(hasPressure
			? { pressure: { cpuSomeAvg10: pressure[0]!, memorySomeAvg10: pressure[1]!, ioSomeAvg10: pressure[2]! } }
			: {}),
	};
}
