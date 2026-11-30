/** Types of progress reports, stage spans and the latest-snapshot sink. @module */
import type { Value as JsonValue } from '@okikio/collection/record/json';
import type { Attributes, Instrument } from '../instrument.ts';

/** The part of an execution context that progress needs: its identity and its borrowed instrument. */
export interface ProgressContextType {
	/** Operation identity; it keys a snapshot when no run is named. */
	readonly id: string;
	/** Instrument that receives progress events and stage spans. */
	readonly instrument?: Instrument;
}

/** One progress report. */
export interface ProgressValueType {
	/** Units done so far. */
	readonly done: number;
	/** Units in all, when known. */
	readonly total?: number;
	/** Current stage name. */
	readonly stage?: string;
	/** Small JSON detail for a person, such as the current file name. */
	readonly detail?: JsonValue;
	/** Run and job the report belongs to. Defaults to the context's operation identity. */
	readonly key?: ProgressKeyType;
}

/** Key of one latest snapshot. */
export interface ProgressKeyType {
	/** Run identity. */
	readonly run: string;
	/** Job identity inside the run, when the report belongs to one job. */
	readonly job?: string;
}

/** Latest snapshot of one key. */
export interface SnapshotType {
	/** Units done so far. */
	readonly done: number;
	/** Units in all, when known. */
	readonly total?: number;
	/** Current stage name. */
	readonly stage?: string;
	/** JSON detail; dropped first when the run's byte budget is full. */
	readonly detail?: JsonValue;
	/** Instant of the report, from the telemetry clock. */
	readonly at: string;
}

/** Handle of one open stage. */
export interface StageType extends AsyncDisposable {
	/** Stage name. */
	readonly name: string;
	/** End the stage and wait for its span to close. A second call returns the same Promise. */
	end(): Promise<void>;
}

/** Attributes of a stage span. */
export type StageAttributesType = Attributes;

/** Options of the latest-snapshot sink. */
export interface LatestOptionsType {
	/** Store one snapshot. Only the newest pending snapshot of a key is written; older ones are skipped. */
	readonly write: (key: ProgressKeyType, snapshot: SnapshotType) => Promise<void>;
	/** Largest UTF-8 size of all stored snapshots of one run, in bytes. */
	readonly bytesPerRun: number;
}
