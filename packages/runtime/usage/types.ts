/** Types of resource usage readings. @module */

/** An exact counter, or `'unavailable'` when this host or permission set cannot read it. */
export type CounterType = bigint | 'unavailable';

/** What one reading measures: one process, or the cgroup of the current process. */
export type UsageTargetType = { readonly pid: number | 'self' } | { readonly cgroup: true };

/** Pressure stall averages over the last 10 seconds, in percent. */
export interface PressureType {
	/** Share of time at least one task waited for CPU. */
	readonly cpuSomeAvg10: number;
	/** Share of time at least one task waited for memory. */
	readonly memorySomeAvg10: number;
	/** Share of time at least one task waited for I/O. */
	readonly ioSomeAvg10: number;
}

/** One reading. Every counter is an exact integer or `'unavailable'`. */
export interface UsageType {
	/** Reading instant as RFC 3339 text with an offset. */
	readonly at: string;
	/** Whether the counters belong to one process or to a cgroup. */
	readonly scope: 'process' | 'cgroup';
	/** CPU time in nanoseconds. A process has no throttled time, so that counter is unavailable for it. */
	readonly cpu: {
		readonly userNs: CounterType;
		readonly systemNs: CounterType;
		readonly throttledNs: CounterType;
	};
	/**
	 * Memory in bytes.
	 *
	 * For a process: `rssBytes` is the resident set, `peakBytes` its high-water mark, and `currentBytes` equals
	 * `rssBytes`. For a cgroup: `rssBytes` is anonymous memory, `currentBytes` all charged memory, and `peakBytes` the
	 * cgroup's high-water mark.
	 */
	readonly memory: {
		readonly rssBytes: CounterType;
		readonly peakBytes: CounterType;
		readonly currentBytes: CounterType;
	};
	/** Bytes that reached or came from storage, not the page cache. */
	readonly io: {
		readonly readBytes: CounterType;
		readonly writeBytes: CounterType;
	};
	/**
	 * Network bytes of every interface except loopback.
	 *
	 * Linux counts these per network namespace. They are exact for a container or a child with its own namespace, and
	 * include other processes in a shared namespace. `scope` says so.
	 */
	readonly net: {
		readonly scope: 'namespace';
		readonly rxBytes: CounterType;
		readonly txBytes: CounterType;
	};
	/** Pressure stall averages; present only for a cgroup v2 reading that can read them. */
	readonly pressure?: PressureType;
}

/** Usage between two readings. */
export interface UsageDeltaType {
	/** First reading instant. */
	readonly from: string;
	/** Second reading instant. */
	readonly to: string;
	/** Scope of both readings. */
	readonly scope: 'process' | 'cgroup';
	/** Elapsed wall time in nanoseconds. */
	readonly wallNs: bigint;
	/** CPU time used between the readings. */
	readonly cpu: {
		readonly userNs: CounterType;
		readonly systemNs: CounterType;
		readonly throttledNs: CounterType;
	};
	/** Peak is the larger high-water mark of the two readings; the other values come from the second reading. */
	readonly memory: {
		readonly rssBytes: CounterType;
		readonly peakBytes: CounterType;
		readonly currentBytes: CounterType;
	};
	/** Storage bytes moved between the readings. */
	readonly io: {
		readonly readBytes: CounterType;
		readonly writeBytes: CounterType;
	};
	/** Namespace network bytes moved between the readings. */
	readonly net: {
		readonly scope: 'namespace';
		readonly rxBytes: CounterType;
		readonly txBytes: CounterType;
	};
}

/** Options of one reading. */
export interface ReadOptionsType {
	/**
	 * File system root that holds `proc/` and `sys/fs/cgroup/`. Tests point it at recorded files; a container that
	 * mounts the host's files elsewhere can point it there. @default '/'
	 */
	readonly root?: string;
	/** Clock that gives the reading instant. @default the system clock */
	readonly now?: () => string;
}
