/**
 * Standard usage meters, defined once so every product names CPU, memory, I/O, network and wait time the same way.
 *
 * Every meter here has an exact `integer` value and a unit of `ns` or `byte`. Products add their own meters beside
 * these. Use `meter.usage()` to record the standard meters from one usage delta of `@okikio/runtime/usage`.
 *
 * @example
 * ```ts
 * import * as standard from '@okikio/capability/effect/meter/standard';
 * console.log(standard.CpuUser.id, standard.CpuUser.unit);
 * ```
 *
 * @module
 */
import { catalog, define } from './mod.ts';
import type { MeterCatalog, MeterDefinition } from './types.ts';

/** CPU time in user mode. */
export const CpuUser: MeterDefinition = define({
	id: 'usage.cpu.user',
	description: 'CPU time in user mode.',
	unit: 'ns',
	aggregation: 'sum',
	value: 'integer',
});

/** CPU time in the kernel on behalf of the work. */
export const CpuSystem: MeterDefinition = define({
	id: 'usage.cpu.system',
	description: 'CPU time in the kernel.',
	unit: 'ns',
	aggregation: 'sum',
	value: 'integer',
});

/** Time a cgroup could run but its CPU limit stopped it. */
export const CpuThrottled: MeterDefinition = define({
	id: 'usage.cpu.throttled',
	description: 'CPU time held back by a CPU limit.',
	unit: 'ns',
	aggregation: 'sum',
	value: 'integer',
});

/** Largest memory in use at one time. */
export const MemoryPeak: MeterDefinition = define({
	id: 'usage.memory.peak',
	description: 'Largest memory in use at one time.',
	unit: 'byte',
	aggregation: 'max',
	value: 'integer',
});

/** Bytes read from storage, not from the page cache. */
export const IoRead: MeterDefinition = define({
	id: 'usage.io.read',
	description: 'Bytes read from storage.',
	unit: 'byte',
	aggregation: 'sum',
	value: 'integer',
});

/** Bytes written to storage. */
export const IoWrite: MeterDefinition = define({
	id: 'usage.io.write',
	description: 'Bytes written to storage.',
	unit: 'byte',
	aggregation: 'sum',
	value: 'integer',
});

/** Bytes received by the network namespace. */
export const NetRx: MeterDefinition = define({
	id: 'usage.net.rx',
	networkScope: 'namespace',
	description: 'Bytes received over the network.',
	unit: 'byte',
	aggregation: 'sum',
	value: 'integer',
});

/** Bytes sent by the network namespace. */
export const NetTx: MeterDefinition = define({
	id: 'usage.net.tx',
	networkScope: 'namespace',
	description: 'Bytes sent over the network.',
	unit: 'byte',
	aggregation: 'sum',
	value: 'integer',
});

/** Elapsed wall time of the work. */
export const Wall: MeterDefinition = define({
	id: 'usage.wall',
	description: 'Elapsed wall time.',
	unit: 'ns',
	aggregation: 'sum',
	value: 'integer',
});

/**
 * Time from acceptance of a job to the start of its attempt.
 *
 * `scope.1` and `scope.2` hold the first two segments of the job's scope path. They are `low` attributes, so a fairness
 * report can group wait time by tenant and by the level below it. Deeper segments are left out to keep the count of
 * groups small.
 */
export const QueueWait: MeterDefinition = define({
	id: 'usage.queue.wait',
	description: 'Time from job acceptance to attempt start.',
	unit: 'ns',
	aggregation: 'histogram',
	value: 'integer',
	attributes: {
		'scope.1': { type: 'string' },
		'scope.2': { type: 'string' },
	},
});

/** Every standard usage meter, by name. */
export const Usage: MeterCatalog<{
	readonly CpuUser: MeterDefinition;
	readonly CpuSystem: MeterDefinition;
	readonly CpuThrottled: MeterDefinition;
	readonly MemoryPeak: MeterDefinition;
	readonly IoRead: MeterDefinition;
	readonly IoWrite: MeterDefinition;
	readonly NetRx: MeterDefinition;
	readonly NetTx: MeterDefinition;
	readonly Wall: MeterDefinition;
	readonly QueueWait: MeterDefinition;
}> = catalog('usage', {
	CpuUser,
	CpuSystem,
	CpuThrottled,
	MemoryPeak,
	IoRead,
	IoWrite,
	NetRx,
	NetTx,
	Wall,
	QueueWait,
});

export { usage, usageBatch } from './usage.ts';
export type { UsageOptionsType } from './usage.ts';
export type { CounterType, UsageDeltaType } from '@okikio/runtime/usage';
